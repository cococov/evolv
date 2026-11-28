ALTER TABLE requests ADD COLUMN metadata_version integer NOT NULL DEFAULT 0;
ALTER TABLE feedback_items ADD COLUMN version integer NOT NULL DEFAULT 0;
ALTER TABLE roadmap_entries ADD COLUMN client_id uuid, ADD UNIQUE(project,client_id);
