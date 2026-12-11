ALTER TABLE projects
  ADD COLUMN board_column_limit integer NOT NULL DEFAULT 10
  CHECK (board_column_limit > 0);
