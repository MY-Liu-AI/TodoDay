package api

import (
	"net/http"
	"strings"
	"testing"
)

// 今日灵感端到端契约：创建（幂等）/列表/编辑（409）/软删/恢复/校验/越权。
func TestInspirationLifecycle(t *testing.T) {
	e := newTestEnv(t)
	e.register("inspiration-user", "password123")
	wid := e.wid()

	// 记一条（带 clientId）。
	resp, out := e.do("POST", wu(wid)+"/inspiration", map[string]any{
		"body": "给复盘页加一句「明天最重要的事」 #产品", "clientId": "nt-1",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create: %d", resp.StatusCode)
	}
	nid := int64(out["id"].(float64))
	if out["body"] != "给复盘页加一句「明天最重要的事」 #产品" || out["version"] != float64(1) {
		t.Fatalf("字段不对：%v", out)
	}

	// 幂等重放：同 clientId 返回同一行，不产生重复。
	resp, out2 := e.do("POST", wu(wid)+"/inspiration", map[string]any{
		"body": "重放的另一条", "clientId": "nt-1",
	})
	if resp.StatusCode != http.StatusCreated || int64(out2["id"].(float64)) != nid {
		t.Fatalf("幂等重放应返回原行：%d %v", resp.StatusCode, out2)
	}

	// 再记一条，列表新的在前。
	e.do("POST", wu(wid)+"/inspiration", map[string]any{"body": "第二条"})
	resp, out = e.do("GET", wu(wid)+"/inspiration", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("list: %d", resp.StatusCode)
	}
	notes := out["notes"].([]any)
	if len(notes) != 2 || notes[0].(map[string]any)["body"] != "第二条" {
		t.Fatalf("列表应 2 条且新的在前：%v", out)
	}

	// 编辑：version 1 → 2；过期 version → 409。
	resp, out = e.do("PATCH", wu(wid)+"/inspiration/"+itoa(nid), map[string]any{
		"body": "改过的稿 #写作", "version": 1,
	})
	if resp.StatusCode != http.StatusOK || out["version"] != float64(2) || out["body"] != "改过的稿 #写作" {
		t.Fatalf("update: %d %v", resp.StatusCode, out)
	}
	resp, _ = e.do("PATCH", wu(wid)+"/inspiration/"+itoa(nid), map[string]any{
		"body": "并发旧稿", "version": 1,
	})
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("过期 version 应 409，得到 %d", resp.StatusCode)
	}

	// 软删 → 列表消失；恢复 → 回来。
	resp, _ = e.do("POST", wu(wid)+"/inspiration/delete", map[string]any{"ids": []int64{nid}})
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("delete: %d", resp.StatusCode)
	}
	_, out = e.do("GET", wu(wid)+"/inspiration", nil)
	if len(out["notes"].([]any)) != 1 {
		t.Fatalf("软删后应剩 1 条：%v", out)
	}
	resp, out = e.do("POST", wu(wid)+"/inspiration/restore", map[string]any{"ids": []int64{nid}})
	if resp.StatusCode != http.StatusOK || len(out["notes"].([]any)) != 1 {
		t.Fatalf("restore: %d %v", resp.StatusCode, out)
	}
	_, out = e.do("GET", wu(wid)+"/inspiration", nil)
	if len(out["notes"].([]any)) != 2 {
		t.Fatalf("恢复后应回到 2 条：%v", out)
	}
}

func TestInspirationValidation(t *testing.T) {
	e := newTestEnv(t)
	e.register("inspiration-check", "password123")
	wid := e.wid()

	// 空正文 / 全空白正文 / 超长 clientId。
	cases := []map[string]any{
		{"body": ""},
		{"body": "   "},
		{"body": "ok", "clientId": strings.Repeat("c", 65)},
	}
	for i, body := range cases {
		resp, _ := e.do("POST", wu(wid)+"/inspiration", body)
		if resp.StatusCode != http.StatusBadRequest {
			t.Fatalf("用例 %d 应 400，得到 %d", i, resp.StatusCode)
		}
	}

	// 不存在的条目 → 404。
	resp, _ := e.do("PATCH", wu(wid)+"/inspiration/424242", map[string]any{"body": "x", "version": 1})
	if resp.StatusCode != http.StatusNotFound {
		t.Fatalf("不存在条目应 404，得到 %d", resp.StatusCode)
	}
	// 空 ids → 400。
	resp, _ = e.do("POST", wu(wid)+"/inspiration/delete", map[string]any{"ids": []int64{}})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("空 ids 应 400，得到 %d", resp.StatusCode)
	}
}

// 越权用例：入侵者对他人工作区的灵感全部 403。
func TestInspirationCrossWorkspaceDenied(t *testing.T) {
	e := newTestEnv(t)
	e.register("inspiration-owner", "password123")
	jarOwner := cloneJar(e.cj)
	widB := e.wid()
	resp, out := e.do("POST", wu(widB)+"/inspiration", map[string]any{"body": "别人的灵感"})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create: %d", resp.StatusCode)
	}
	nid := int64(out["id"].(float64))

	e.register("inspiration-intruder", "password123")
	jarIntruder := cloneJar(e.cj)

	cases := []struct {
		method, path string
		body         any
	}{
		{"GET", wu(widB) + "/inspiration", nil},
		{"POST", wu(widB) + "/inspiration", map[string]any{"body": "x"}},
		{"PATCH", wu(widB) + "/inspiration/" + itoa(nid), map[string]any{"body": "x", "version": 1}},
		{"POST", wu(widB) + "/inspiration/delete", map[string]any{"ids": []int64{nid}}},
		{"POST", wu(widB) + "/inspiration/restore", map[string]any{"ids": []int64{nid}}},
	}
	e.cj = jarIntruder
	for _, tc := range cases {
		resp, _ := e.do(tc.method, tc.path, tc.body)
		if resp.StatusCode != http.StatusForbidden {
			t.Fatalf("入侵者 %s %s 应 403，得到 %d", tc.method, tc.path, resp.StatusCode)
		}
	}
	e.cj = jarOwner
	resp, _ = e.do("GET", wu(widB)+"/inspiration", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("拥有者读灵感应 200，得到 %d", resp.StatusCode)
	}
}
