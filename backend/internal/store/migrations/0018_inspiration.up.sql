-- 0018_inspiration: 今日灵感。每行是一条 Markdown 速记。
-- body 是唯一内容字段（Markdown 源码）；标签不建表、不建字段，读取时从
-- body 解析（#xx 语法，前后端同一口径）。client_id 是创建幂等键：响应
-- 丢失后重试返回原行，不产生重复条目；version 乐观并发；删除是软删，
-- 撤销走恢复接口。

CREATE TABLE inspiration_notes (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  workspace_id INTEGER NOT NULL REFERENCES workspaces (id) ON DELETE CASCADE,
  created_by   INTEGER NOT NULL REFERENCES users (id),
  body         TEXT NOT NULL,
  client_id    TEXT,
  version      INTEGER NOT NULL DEFAULT 1,
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL,
  deleted_at   TEXT,
  UNIQUE (workspace_id, client_id)
);
CREATE INDEX idx_inspiration_ws_live ON inspiration_notes (workspace_id) WHERE deleted_at IS NULL;
