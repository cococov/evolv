CREATE TABLE request_comment_blocks (
  project text NOT NULL,
  identity uuid NOT NULL,
  PRIMARY KEY(project,identity),
  FOREIGN KEY(project,identity) REFERENCES identities ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS request_staff_comments_time
  ON request_staff_comments(project,request_id,created,id);

CREATE OR REPLACE FUNCTION sync_request_card_progress() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE stage text;
BEGIN
  IF NEW.request_id IS NULL OR (TG_OP = 'UPDATE' AND OLD.column_id = NEW.column_id) THEN RETURN NEW; END IF;
  SELECT CASE
    WHEN lower(btrim(c.title)) IN ('en curso','in progress') THEN 'in_progress'
    WHEN c.position = (SELECT max(position) FROM board_columns WHERE project=NEW.project) THEN 'done'
    WHEN lower(btrim(c.title)) IN ('en revisión','en revision','in review') THEN 'in_review'
    ELSE 'planned' END
  INTO stage FROM board_columns c WHERE (c.project,c.id)=(NEW.project,NEW.column_id);
  UPDATE requests SET development=stage,metadata_version=metadata_version+1
    WHERE (project,id)=(NEW.project,NEW.request_id) AND development IS DISTINCT FROM stage;
  RETURN NEW;
END;
$$;

DROP TRIGGER request_card_moved ON board_cards;
CREATE TRIGGER request_card_moved AFTER INSERT OR UPDATE OF column_id ON board_cards
  FOR EACH ROW EXECUTE FUNCTION sync_request_card_progress();

-- Seed the roadmap from existing linked cards without sending retroactive alerts.
ALTER TABLE requests DISABLE TRIGGER request_changed;
WITH columns AS (
  SELECT *,max(position) OVER (PARTITION BY project) AS last_position FROM board_columns
), progress AS (
  SELECT b.project,b.request_id, CASE
    WHEN lower(btrim(c.title)) IN ('en curso','in progress') THEN 'in_progress'
    WHEN c.position=c.last_position THEN 'done'
    WHEN lower(btrim(c.title)) IN ('en revisión','en revision','in review') THEN 'in_review'
    ELSE 'planned' END AS stage
  FROM board_cards b JOIN columns c ON (c.project,c.id)=(b.project,b.column_id)
  WHERE b.request_id IS NOT NULL
)
UPDATE requests r SET development=p.stage,metadata_version=metadata_version+1
FROM progress p WHERE (r.project,r.id)=(p.project,p.request_id) AND r.development IS DISTINCT FROM p.stage;
ALTER TABLE requests ENABLE TRIGGER request_changed;
