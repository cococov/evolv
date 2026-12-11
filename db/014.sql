CREATE TABLE card_requirements (
  project text NOT NULL,
  card_id uuid NOT NULL,
  required_id uuid NOT NULL,
  kind text NOT NULL CHECK (kind IN ('development','deployment')),
  PRIMARY KEY(project,card_id,required_id,kind),
  CHECK (card_id <> required_id),
  FOREIGN KEY (project,card_id) REFERENCES board_cards ON DELETE CASCADE,
  FOREIGN KEY (project,required_id) REFERENCES board_cards
);
CREATE INDEX card_dependents ON card_requirements(project,required_id);

ALTER TABLE board_cards ADD COLUMN deployed_revision text;

-- A confirmed release survives the normal review -> done transition.
CREATE FUNCTION invalidate_release() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (OLD.title,OLD.description,OLD.tags) IS DISTINCT FROM (NEW.title,NEW.description,NEW.tags)
    OR (OLD.column_id <> NEW.column_id AND NOT EXISTS (
      SELECT FROM board_columns previous JOIN board_columns target USING (project)
      WHERE previous.project=NEW.project AND previous.id=OLD.column_id AND target.id=NEW.column_id
        AND previous.workflow_stage='in_review' AND target.workflow_stage='done'
    ))
  THEN NEW.deployed_revision := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER release_card_changed BEFORE UPDATE OF title,description,tags,column_id ON board_cards
  FOR EACH ROW WHEN (OLD.deployed_revision IS NOT NULL) EXECUTE FUNCTION invalidate_release();

CREATE FUNCTION invalidate_column_releases() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE board_cards SET deployed_revision=NULL
    WHERE project=NEW.project AND column_id=NEW.id AND deployed_revision IS NOT NULL;
  RETURN NEW;
END;
$$;
CREATE TRIGGER release_column_changed AFTER UPDATE OF workflow_stage ON board_columns
  FOR EACH ROW WHEN (OLD.workflow_stage IS DISTINCT FROM NEW.workflow_stage)
  EXECUTE FUNCTION invalidate_column_releases();

-- Propagate a reopened prerequisite to all ancestors of the same kind.
CREATE FUNCTION project_requirements(project_key text)
RETURNS TABLE(card_id uuid,required_id uuid,kind text,pending boolean)
LANGUAGE sql STABLE AS $$
  WITH RECURSIVE links AS (
    SELECT r.card_id,r.required_id,r.kind FROM card_requirements r WHERE r.project=project_key
  ), unmet(id,kind) AS (
    SELECT r.required_id,r.kind FROM links r
      JOIN board_cards b ON b.project=project_key AND b.id=r.required_id
      JOIN board_columns c ON (c.project,c.id)=(b.project,b.column_id)
      WHERE CASE r.kind WHEN 'development' THEN c.workflow_stage IS DISTINCT FROM 'done'
        ELSE b.deployed_revision IS NULL END
    UNION
    SELECT r.card_id,r.kind FROM links r JOIN unmet u ON (r.required_id,r.kind)=(u.id,u.kind)
  )
  SELECT r.card_id,r.required_id,r.kind,u.id IS NOT NULL
  FROM links r LEFT JOIN unmet u ON (u.id,u.kind)=(r.required_id,r.kind)
$$;
