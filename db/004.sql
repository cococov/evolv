ALTER TABLE projects
  ADD COLUMN board_version integer NOT NULL DEFAULT 0,
  ADD COLUMN next_card_number integer NOT NULL DEFAULT 1;

-- Each project owns one board. Column and card IDs are scoped to that board.
CREATE TABLE board_columns (
  project text NOT NULL REFERENCES projects,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  title text NOT NULL,
  color text NOT NULL CHECK (color IN ('slate','amber','violet','green','blue','rose')),
  position integer NOT NULL,
  PRIMARY KEY (project,id),
  UNIQUE (project,position) DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE board_cards (
  project text NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  number integer NOT NULL,
  column_id uuid NOT NULL,
  position integer NOT NULL,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  priority text NOT NULL CHECK (priority IN ('low','medium','high')),
  assignee uuid,
  request_id uuid,
  PRIMARY KEY (project,id),
  UNIQUE (project,number),
  UNIQUE (project,request_id),
  UNIQUE (project,column_id,position) DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY (project,column_id) REFERENCES board_columns,
  FOREIGN KEY (project,assignee) REFERENCES members,
  FOREIGN KEY (project,request_id) REFERENCES requests
);

CREATE FUNCTION unassign_member_cards() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE board_cards SET assignee=NULL WHERE project=OLD.project AND assignee=OLD.admin;
  IF FOUND THEN
    UPDATE projects SET board_version=board_version+1 WHERE key=OLD.project;
  END IF;
  RETURN OLD;
END;
$$;
CREATE TRIGGER unassign_cards BEFORE DELETE ON members
  FOR EACH ROW EXECUTE FUNCTION unassign_member_cards();

CREATE FUNCTION seed_board_columns(project_key text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO board_columns(project,position,title,color) VALUES
    (project_key,0,'Pendiente','slate'), (project_key,1,'En curso','amber'),
    (project_key,2,'En revisión','violet'), (project_key,3,'Hecho','green');
$$;
SELECT seed_board_columns(key) FROM projects;
CREATE FUNCTION initialize_project_board() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM seed_board_columns(NEW.key);
  RETURN NEW;
END;
$$;
CREATE TRIGGER initialize_board AFTER INSERT ON projects
  FOR EACH ROW EXECUTE FUNCTION initialize_project_board();
