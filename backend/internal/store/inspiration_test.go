package store

import (
	"context"
	"errors"
	"strings"
	"testing"
)

func inspirationTestStore(t *testing.T) (*Store, int64, int64) {
	t.Helper()
	st, err := Open(":memory:")
	if err != nil {
		t.Fatal(err)
	}
	if err := st.Migrate(t.Context()); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { st.Close() })
	ctx := context.Background()
	u, err := st.CreateUser(ctx, "inspiration-user", "x")
	if err != nil {
		t.Fatal(err)
	}
	ws, err := st.CreateWorkspaceWithOwner(ctx, u.ID, "个人工作区", "Asia/Shanghai")
	if err != nil {
		t.Fatal(err)
	}
	return st, ws.ID, u.ID
}

func mustCreateNote(t *testing.T, st *Store, wsID, userID int64, body, clientID string) *InspirationNote {
	t.Helper()
	n, err := st.CreateInspirationNote(context.Background(), wsID, userID, body, clientID)
	if err != nil {
		t.Fatal(err)
	}
	return n
}

func TestInspirationCreateIdempotent(t *testing.T) {
	st, wsID, userID := inspirationTestStore(t)
	ctx := context.Background()

	n1 := mustCreateNote(t, st, wsID, userID, "第一条灵感 #产品", "nt-1")
	if n1.ID == 0 || n1.Version != 1 || n1.Body != "第一条灵感 #产品" {
		t.Fatalf("字段不对：%+v", n1)
	}

	// 同 client_id 重放：返回原行，不产生重复。
	n2 := mustCreateNote(t, st, wsID, userID, "重放的另一条", "nt-1")
	if n2.ID != n1.ID {
		t.Fatalf("幂等重放应返回原行：%d != %d", n2.ID, n1.ID)
	}
	notes, err := st.ListInspirationNotes(ctx, wsID, 500)
	if err != nil {
		t.Fatal(err)
	}
	if len(notes) != 1 {
		t.Fatalf("重放产生了重复条目：%d 条", len(notes))
	}

	// 空 client_id 不参与幂等：连记两条各自成行。
	mustCreateNote(t, st, wsID, userID, "无幂等键一", "")
	mustCreateNote(t, st, wsID, userID, "无幂等键二", "")
	notes, err = st.ListInspirationNotes(ctx, wsID, 500)
	if err != nil {
		t.Fatal(err)
	}
	if len(notes) != 3 {
		t.Fatalf("应有 3 条：%d", len(notes))
	}
	// 列表新的在前。
	if notes[0].Body != "无幂等键二" {
		t.Fatalf("列表应按创建时间倒序：%+v", notes[0])
	}
}

func TestInspirationValidation(t *testing.T) {
	st, wsID, userID := inspirationTestStore(t)
	ctx := context.Background()

	if _, err := st.CreateInspirationNote(ctx, wsID, userID, "   ", ""); !errors.Is(err, ErrInvalid) {
		t.Fatalf("空正文应 ErrInvalid：%v", err)
	}
	if _, err := st.CreateInspirationNote(ctx, wsID, userID, strings.Repeat("长", maxInspirationBodyRunes+1), ""); !errors.Is(err, ErrInvalid) {
		t.Fatalf("超长正文应 ErrInvalid：%v", err)
	}
	if _, err := st.CreateInspirationNote(ctx, wsID, userID, "ok", strings.Repeat("c", 65)); !errors.Is(err, ErrInvalid) {
		t.Fatalf("超长 clientId 应 ErrInvalid：%v", err)
	}
}

func TestInspirationUpdateConflict(t *testing.T) {
	st, wsID, userID := inspirationTestStore(t)
	ctx := context.Background()
	n := mustCreateNote(t, st, wsID, userID, "初稿", "nt-u")

	up, err := st.UpdateInspirationNote(ctx, wsID, n.ID, "改过的稿 #写作", 1)
	if err != nil {
		t.Fatal(err)
	}
	if up.Version != 2 || up.Body != "改过的稿 #写作" {
		t.Fatalf("更新不对：%+v", up)
	}

	// 过期 version → ErrConflict；不存在的 id → ErrNotFound。
	if _, err := st.UpdateInspirationNote(ctx, wsID, n.ID, "并发旧稿", 1); !errors.Is(err, ErrConflict) {
		t.Fatalf("过期 version 应 ErrConflict：%v", err)
	}
	if _, err := st.UpdateInspirationNote(ctx, wsID, 99999, " ghost ", 1); !errors.Is(err, ErrNotFound) {
		t.Fatalf("不存在应 ErrNotFound：%v", err)
	}
}

func TestInspirationDeleteRestore(t *testing.T) {
	st, wsID, userID := inspirationTestStore(t)
	ctx := context.Background()
	n1 := mustCreateNote(t, st, wsID, userID, "留", "nt-d1")
	n2 := mustCreateNote(t, st, wsID, userID, "删", "nt-d2")

	if err := st.DeleteInspirationNotes(ctx, wsID, []int64{n2.ID}); err != nil {
		t.Fatal(err)
	}
	notes, err := st.ListInspirationNotes(ctx, wsID, 500)
	if err != nil {
		t.Fatal(err)
	}
	if len(notes) != 1 || notes[0].ID != n1.ID {
		t.Fatalf("软删后应只剩 1 条：%+v", notes)
	}

	// 恢复：回到列表，version +1（软删期间的并发写已被隔离）。
	restored, err := st.RestoreInspirationNotes(ctx, wsID, []int64{n2.ID})
	if err != nil {
		t.Fatal(err)
	}
	if len(restored) != 1 || restored[0].ID != n2.ID || restored[0].Version != 2 {
		t.Fatalf("恢复不对：%+v", restored)
	}
	notes, err = st.ListInspirationNotes(ctx, wsID, 500)
	if err != nil {
		t.Fatal(err)
	}
	if len(notes) != 2 {
		t.Fatalf("恢复后应有 2 条：%d", len(notes))
	}

	// 批量软删任一 id 不存在 → 整体回滚，谁也没删成。
	if err := st.DeleteInspirationNotes(ctx, wsID, []int64{n1.ID, 99999}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("含不存在 id 应 ErrNotFound：%v", err)
	}
	notes, err = st.ListInspirationNotes(ctx, wsID, 500)
	if err != nil {
		t.Fatal(err)
	}
	if len(notes) != 2 {
		t.Fatalf("整体回滚后应仍是 2 条：%d", len(notes))
	}
}

func TestInspirationWorkspaceIsolation(t *testing.T) {
	st, wsID, userID := inspirationTestStore(t)
	ctx := context.Background()
	n := mustCreateNote(t, st, wsID, userID, "工作区 A 的灵感", "nt-x")

	// 另一个工作区：读不到、改不了、删不掉。
	u2, err := st.CreateUser(ctx, "inspiration-user-2", "x")
	if err != nil {
		t.Fatal(err)
	}
	ws2, err := st.CreateWorkspaceWithOwner(ctx, u2.ID, "另一个工作区", "Asia/Shanghai")
	if err != nil {
		t.Fatal(err)
	}
	notes, err := st.ListInspirationNotes(ctx, ws2.ID, 500)
	if err != nil {
		t.Fatal(err)
	}
	if len(notes) != 0 {
		t.Fatalf("跨工作区读到了数据：%d 条", len(notes))
	}
	if _, err := st.UpdateInspirationNote(ctx, ws2.ID, n.ID, "越权改", 1); !errors.Is(err, ErrNotFound) {
		t.Fatalf("跨工作区更新应 ErrNotFound：%v", err)
	}
	if err := st.DeleteInspirationNotes(ctx, ws2.ID, []int64{n.ID}); !errors.Is(err, ErrNotFound) {
		t.Fatalf("跨工作区删除应 ErrNotFound：%v", err)
	}
}
