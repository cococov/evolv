ALTER TABLE projects ADD COLUMN instance_id uuid NOT NULL DEFAULT gen_random_uuid();

ALTER TABLE audit DROP CONSTRAINT audit_project_fkey,
 ADD FOREIGN KEY(project) REFERENCES projects ON DELETE CASCADE;
CREATE INDEX audit_project ON audit(project);
