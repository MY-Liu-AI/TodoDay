package api

import (
	"net/http"
	"strings"
	"testing"
)

// 任务 Markdown 正文（b）端到端契约：创建携带 → 列表返回 → 编辑更新 →
// 冲突回执带最新 body；超 4000 字 400。
func TestTaskBodyLifecycle(t *testing.T) {
	e := newTestEnv(t)
	e.register("task-body-user", "password123")
	wid := e.wid()

	// 创建带正文。
	resp, out := e.do("POST", wu(wid)+"/tasks", map[string]any{
		"t": "写周报", "b": "## 大纲\n\n- 本周产出\n- [ ] 下周计划", "clientId": "tb-1",
	})
	if resp.StatusCode != http.StatusCreated {
		t.Fatalf("create: %d", resp.StatusCode)
	}
	tid := out["id"].(string)
	if out["b"] != "## 大纲\n\n- 本周产出\n- [ ] 下周计划" {
		t.Fatalf("创建未携带正文：%v", out)
	}

	// 幂等重放返回原行（含正文）。
	resp, out2 := e.do("POST", wu(wid)+"/tasks", map[string]any{"t": "别的", "b": "别的", "clientId": "tb-1"})
	if resp.StatusCode != http.StatusCreated || out2["id"] != tid || out2["b"] != out["b"] {
		t.Fatalf("幂等重放应返回原行：%d %v", resp.StatusCode, out2)
	}

	// 列表返回正文。
	resp, out = e.do("GET", wu(wid)+"/tasks", nil)
	if resp.StatusCode != http.StatusOK {
		t.Fatalf("list: %d", resp.StatusCode)
	}
	tasks := out["tasks"].([]any)
	if len(tasks) != 1 || tasks[0].(map[string]any)["b"] != "## 大纲\n\n- 本周产出\n- [ ] 下周计划" {
		t.Fatalf("列表应带正文：%v", out)
	}

	// 编辑更新正文（version 1 → 2）。
	resp, out = e.do("PATCH", wu(wid)+"/tasks/"+tid, map[string]any{
		"t": "写周报", "b": "改过的正文 #工作", "version": 1,
	})
	if resp.StatusCode != http.StatusOK || out["b"] != "改过的正文 #工作" || out["version"] != float64(2) {
		t.Fatalf("update: %d %v", resp.StatusCode, out)
	}

	// 过期 version → 409，回执携带服务端最新任务（含 body）。
	resp, out = e.do("PATCH", wu(wid)+"/tasks/"+tid, map[string]any{
		"t": "写周报", "b": "并发旧稿", "version": 1,
	})
	if resp.StatusCode != http.StatusConflict {
		t.Fatalf("过期 version 应 409，得到 %d", resp.StatusCode)
	}
	cur := out["task"].(map[string]any)
	if cur["b"] != "改过的正文 #工作" {
		t.Fatalf("409 回执应携带最新正文：%v", cur)
	}

	// 清空正文合法（回到无正文状态）。
	resp, out = e.do("PATCH", wu(wid)+"/tasks/"+tid, map[string]any{"t": "写周报", "b": "", "version": 2})
	if resp.StatusCode != http.StatusOK || out["b"] != "" {
		t.Fatalf("清空正文: %d %v", resp.StatusCode, out)
	}

	// 正文超 4000 字 → 400。
	resp, _ = e.do("POST", wu(wid)+"/tasks", map[string]any{"t": "x", "b": strings.Repeat("长", 4001)})
	if resp.StatusCode != http.StatusBadRequest {
		t.Fatalf("超长正文应 400，得到 %d", resp.StatusCode)
	}
}
