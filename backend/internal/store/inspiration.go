package store

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"strings"
)

// InspirationNote 是一条 Markdown 速记（今日灵感）。Body 是唯一内容字段；
// 标签不建表、不建字段，读取时从 Body 解析（#xx 语法，前后端同一口径，
// 前端实现见 lib/markdown.js）。
type InspirationNote struct {
	ID        int64  `json:"id"`
	Body      string `json:"body"`
	Version   int64  `json:"version"`
	CreatedAt string `json:"createdAt"`
	UpdatedAt string `json:"updatedAt"`
}

// 灵感不是文档：正文限 4000 字，超了说明该拆成任务或目标，而不是继续堆。
const maxInspirationBodyRunes = 4000

func validateInspirationBody(body string) error {
	if strings.TrimSpace(body) == "" {
		return fmt.Errorf("%w: 内容不能为空", ErrInvalid)
	}
	if len([]rune(body)) > maxInspirationBodyRunes {
		return fmt.Errorf("%w: 正文过长（%d 字上限）", ErrInvalid, maxInspirationBodyRunes)
	}
	return nil
}

const inspirationCols = `id, body, version, created_at, updated_at`

func scanInspirationNote(row interface{ Scan(...any) error }) (*InspirationNote, error) {
	var n InspirationNote
	err := row.Scan(&n.ID, &n.Body, &n.Version, &n.CreatedAt, &n.UpdatedAt)
	if errors.Is(err, sql.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	return &n, nil
}

func inspirationByClientTx(ctx context.Context, tx *sql.Tx, wsID int64, clientID string) (*InspirationNote, error) {
	return scanInspirationNote(tx.QueryRowContext(ctx,
		`SELECT `+inspirationCols+` FROM inspiration_notes WHERE workspace_id = ? AND client_id = ?`, wsID, clientID))
}

func loadInspirationNoteTx(ctx context.Context, tx *sql.Tx, wsID, id int64) (*InspirationNote, error) {
	return scanInspirationNote(tx.QueryRowContext(ctx,
		`SELECT `+inspirationCols+` FROM inspiration_notes WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL`, id, wsID))
}

// CreateInspirationNote 记一条。clientID 使创建幂等：响应丢失后重试返回
// 原行，不产生重复（重放不区分 soft-deleted，与账目同约定）。
func (s *Store) CreateInspirationNote(ctx context.Context, wsID, userID int64, body, clientID string) (*InspirationNote, error) {
	if err := validateInspirationBody(body); err != nil {
		return nil, err
	}
	if len(clientID) > 64 {
		return nil, fmt.Errorf("%w: clientId 过长", ErrInvalid)
	}
	now := formatTime(nowUTC())
	var created *InspirationNote
	err := s.ExecTx(ctx, func(tx *sql.Tx) error {
		// Idempotent replay.
		if clientID != "" {
			existing, err := inspirationByClientTx(ctx, tx, wsID, clientID)
			if err == nil {
				created = existing
				return nil
			}
			if !errors.Is(err, ErrNotFound) {
				return err
			}
		}
		var clientArg any
		if clientID != "" {
			clientArg = clientID
		}
		res, err := tx.ExecContext(ctx,
			`INSERT INTO inspiration_notes
			   (workspace_id, created_by, body, client_id, version, created_at, updated_at)
			 VALUES (?, ?, ?, ?, 1, ?, ?)`,
			wsID, userID, body, clientArg, now, now)
		if err != nil {
			if isUniqueViolation(err) && clientID != "" {
				existing, err2 := inspirationByClientTx(ctx, tx, wsID, clientID)
				if err2 != nil {
					return err2
				}
				created = existing
				return nil
			}
			return err
		}
		id, err := res.LastInsertId()
		if err != nil {
			return err
		}
		n, err := loadInspirationNoteTx(ctx, tx, wsID, id)
		if err != nil {
			return err
		}
		created = n
		return nil
	})
	if err != nil {
		return nil, err
	}
	return created, nil
}

// UpdateInspirationNote 应用乐观并发保护的编辑。version 不匹配返回
// ErrConflict（与账目同约定：409 只带提示，客户端重拉列表对齐）。
func (s *Store) UpdateInspirationNote(ctx context.Context, wsID, id int64, body string, version int64) (*InspirationNote, error) {
	if err := validateInspirationBody(body); err != nil {
		return nil, err
	}
	now := formatTime(nowUTC())
	var out *InspirationNote
	err := s.ExecTx(ctx, func(tx *sql.Tx) error {
		res, err := tx.ExecContext(ctx,
			`UPDATE inspiration_notes SET body = ?, version = version + 1, updated_at = ?
			 WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL AND version = ?`,
			body, now, id, wsID, version)
		if err != nil {
			return err
		}
		n, err := res.RowsAffected()
		if err != nil {
			return err
		}
		if n == 0 {
			// 区分「不存在」与「版本冲突」：存在但版本不对 → conflict。
			var exists int
			if err := tx.QueryRowContext(ctx,
				`SELECT COUNT(1) FROM inspiration_notes WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL`, id, wsID).Scan(&exists); err != nil {
				return err
			}
			if exists == 0 {
				return ErrNotFound
			}
			return ErrConflict
		}
		note, err := loadInspirationNoteTx(ctx, tx, wsID, id)
		if err != nil {
			return err
		}
		out = note
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// DeleteInspirationNotes 批量软删（单事务，任一 id 不存在则整体回滚）。
func (s *Store) DeleteInspirationNotes(ctx context.Context, wsID int64, ids []int64) error {
	now := formatTime(nowUTC())
	return s.ExecTx(ctx, func(tx *sql.Tx) error {
		for _, id := range ids {
			res, err := tx.ExecContext(ctx,
				`UPDATE inspiration_notes SET deleted_at = ?, updated_at = ? WHERE id = ? AND workspace_id = ? AND deleted_at IS NULL`,
				now, now, id, wsID)
			if err != nil {
				return err
			}
			n, err := res.RowsAffected()
			if err != nil {
				return err
			}
			if n == 0 {
				return ErrNotFound
			}
		}
		return nil
	})
}

// RestoreInspirationNotes 撤销删除，返回恢复后的完整条目（供前端直接放回列表）。
func (s *Store) RestoreInspirationNotes(ctx context.Context, wsID int64, ids []int64) ([]InspirationNote, error) {
	now := formatTime(nowUTC())
	out := []InspirationNote{}
	err := s.ExecTx(ctx, func(tx *sql.Tx) error {
		for _, id := range ids {
			res, err := tx.ExecContext(ctx,
				`UPDATE inspiration_notes SET deleted_at = NULL, version = version + 1, updated_at = ? WHERE id = ? AND workspace_id = ?`,
				now, id, wsID)
			if err != nil {
				return err
			}
			n, err := res.RowsAffected()
			if err != nil {
				return err
			}
			if n == 0 {
				return ErrNotFound
			}
			note, err := loadInspirationNoteTx(ctx, tx, wsID, id)
			if err != nil {
				return err
			}
			out = append(out, *note)
		}
		return nil
	})
	if err != nil {
		return nil, err
	}
	return out, nil
}

// ListInspirationNotes 返回工作区全部未删灵感（新的在前）。个人速记量级
// 小，v1 不做分页；limit 兜底防异常膨胀。
func (s *Store) ListInspirationNotes(ctx context.Context, wsID int64, limit int) ([]InspirationNote, error) {
	if limit <= 0 || limit > 500 {
		limit = 500
	}
	var out []InspirationNote
	err := s.ExecTx(ctx, func(tx *sql.Tx) error {
		rows, err := tx.QueryContext(ctx,
			`SELECT `+inspirationCols+` FROM inspiration_notes
			 WHERE workspace_id = ? AND deleted_at IS NULL
			 ORDER BY created_at DESC, id DESC LIMIT ?`, wsID, limit)
		if err != nil {
			return err
		}
		defer rows.Close()
		for rows.Next() {
			n, err := scanInspirationNote(rows)
			if err != nil {
				return err
			}
			out = append(out, *n)
		}
		return rows.Err()
	})
	if err != nil {
		return nil, err
	}
	if out == nil {
		out = []InspirationNote{}
	}
	return out, nil
}
