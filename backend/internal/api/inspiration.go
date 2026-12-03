package api

import (
	"net/http"
	"strconv"
	"strings"

	"tododay/internal/store"
)

// 今日灵感：Markdown 速记。成员级（与账目同一边界——个人生产力数据，
// 不设 owner 边界）。标签不建字段：唯一数据源是正文里的 #标签，服务端
// 只存 body，解析全部发生在前端（lib/markdown.js）。

func (s *Server) listInspiration(w http.ResponseWriter, r *http.Request, u *store.User, wid int64) {
	notes, err := s.st.ListInspirationNotes(r.Context(), wid, 500)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"notes": notes})
}

func (s *Server) createInspiration(w http.ResponseWriter, r *http.Request, u *store.User, wid int64) {
	var in struct {
		Body     string `json:"body"`
		ClientID string `json:"clientId"`
	}
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "validation_failed", "请求格式错误")
		return
	}
	body := strings.TrimSpace(in.Body)
	if body == "" {
		writeError(w, http.StatusBadRequest, "validation_failed", "内容不能为空")
		return
	}
	n, err := s.st.CreateInspirationNote(r.Context(), wid, u.ID, body, in.ClientID)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusCreated, n)
}

func (s *Server) updateInspiration(w http.ResponseWriter, r *http.Request, u *store.User, wid int64) {
	var in struct {
		Body    string `json:"body"`
		Version int64  `json:"version"`
	}
	if err := decodeJSON(r, &in); err != nil {
		writeError(w, http.StatusBadRequest, "validation_failed", "请求格式错误")
		return
	}
	body := strings.TrimSpace(in.Body)
	if body == "" {
		writeError(w, http.StatusBadRequest, "validation_failed", "内容不能为空；想删掉就用删除")
		return
	}
	nid, ok := parseNID(w, r)
	if !ok {
		return
	}
	n, err := s.st.UpdateInspirationNote(r.Context(), wid, nid, body, in.Version)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, n)
}

func (s *Server) deleteInspiration(w http.ResponseWriter, r *http.Request, u *store.User, wid int64) {
	ids, ok := readInspirationIDs(w, r)
	if !ok {
		return
	}
	if err := s.st.DeleteInspirationNotes(r.Context(), wid, ids); err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"deleted": ids, "restorable": true})
}

func (s *Server) restoreInspiration(w http.ResponseWriter, r *http.Request, u *store.User, wid int64) {
	ids, ok := readInspirationIDs(w, r)
	if !ok {
		return
	}
	notes, err := s.st.RestoreInspirationNotes(r.Context(), wid, ids)
	if err != nil {
		mapStoreError(w, err)
		return
	}
	writeJSON(w, http.StatusOK, map[string]any{"notes": notes})
}

// readInspirationIDs decodes a batch of numeric inspiration note ids（1–500）。
func readInspirationIDs(w http.ResponseWriter, r *http.Request) ([]int64, bool) {
	var in struct {
		IDs []int64 `json:"ids"`
	}
	if err := decodeJSON(r, &in); err != nil || len(in.IDs) == 0 {
		writeError(w, http.StatusBadRequest, "validation_failed", "ids 不能为空")
		return nil, false
	}
	if len(in.IDs) > maxBatch {
		writeError(w, http.StatusBadRequest, "validation_failed", "单次最多 500 项")
		return nil, false
	}
	return in.IDs, true
}

func parseNID(w http.ResponseWriter, r *http.Request) (int64, bool) {
	nid, err := strconv.ParseInt(r.PathValue("nid"), 10, 64)
	if err != nil || nid <= 0 {
		writeError(w, http.StatusBadRequest, "validation_failed", "无效的灵感 ID")
		return 0, false
	}
	return nid, true
}
