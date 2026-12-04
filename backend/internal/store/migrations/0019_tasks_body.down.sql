-- 0019_tasks_body rollback: drop the markdown body column (SQLite >= 3.35
-- supports DROP COLUMN; modernc.org/sqlite is far newer).

ALTER TABLE tasks DROP COLUMN body;
