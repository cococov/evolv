ALTER TABLE projects ADD COLUMN codex_repository text;

CREATE TABLE codex_credentials (
  project text NOT NULL REFERENCES projects(key) ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  issuer uuid NOT NULL REFERENCES admins(id),
  digest text NOT NULL UNIQUE,
  name text NOT NULL,
  can_write boolean NOT NULL,
  created timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(project,id)
);
