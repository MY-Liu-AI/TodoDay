-- 0019_tasks_body: 任务的 Markdown 正文（描述）。空串 = 无正文（默认），
-- 与标题互补：标题是一句话，正文承载大纲/清单/参考资料（GFM 子集渲染
-- 在前端 lib/markdown.js，与今日灵感同一渲染器）。上限 4000 字在 API 层
-- 校验；正文变更走与标题相同的 updateTask 乐观并发，不单独记 task_events。

ALTER TABLE tasks ADD COLUMN body TEXT NOT NULL DEFAULT '';
