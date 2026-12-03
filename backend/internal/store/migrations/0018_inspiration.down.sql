-- 0018_inspiration rollback: drops the inspiration notes (a pure add-on
-- module; nothing else references these rows).

DROP TABLE IF EXISTS inspiration_notes;
