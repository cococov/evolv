ALTER TABLE requests ADD COLUMN category text CHECK (category ~ '^[a-z][a-z0-9-]{0,31}$');
CREATE INDEX request_duplicates ON requests(project,duplicate_of) WHERE duplicate_of IS NOT NULL;

-- Earlier versions stored a manually selected root and kept each request's votes.
WITH roots AS (
  SELECT DISTINCT project,duplicate_of AS id FROM requests WHERE duplicate_of IS NOT NULL
), ranked AS (
  SELECT r.project,r.id,first_value(r.id) OVER (
    PARTITION BY roots.project,roots.id ORDER BY count(v.identity) DESC,r.created,r.id
  ) AS winner
  FROM roots JOIN requests r ON r.project=roots.project AND coalesce(r.duplicate_of,r.id)=roots.id
  LEFT JOIN votes v ON (v.project,v.request)=(r.project,r.id)
  GROUP BY roots.project,roots.id,r.project,r.id,r.created
)
UPDATE requests r SET duplicate_of=nullif(ranked.winner,r.id),metadata_version=r.metadata_version+1
FROM ranked WHERE (r.project,r.id)=(ranked.project,ranked.id)
  AND r.duplicate_of IS DISTINCT FROM nullif(ranked.winner,r.id);

CREATE TABLE request_staff_comments (
  project text NOT NULL,
  request_id uuid NOT NULL,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  body text NOT NULL,
  created timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(project,request_id,id),
  FOREIGN KEY(project,request_id) REFERENCES requests ON DELETE CASCADE
);

CREATE TABLE request_submission_blocks (
  project text NOT NULL REFERENCES projects ON DELETE CASCADE,
  source text NOT NULL,
  subject text NOT NULL,
  PRIMARY KEY(project,source,subject)
);

CREATE TABLE request_notifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project text NOT NULL,
  recipient uuid NOT NULL,
  request_id uuid NOT NULL,
  title text NOT NULL,
  kind text NOT NULL CHECK(kind IN ('approved','rejected','in_progress','done')),
  created timestamptz NOT NULL DEFAULT now(),
  read_at timestamptz,
  FOREIGN KEY(project,recipient) REFERENCES identities ON DELETE CASCADE,
  FOREIGN KEY(project,request_id) REFERENCES requests ON DELETE CASCADE
);
CREATE INDEX request_notifications_inbox ON request_notifications(project,recipient,created DESC,id);

CREATE FUNCTION notify_request_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.author IS NULL THEN RETURN NEW; END IF;
  IF (TG_OP = 'INSERT' OR NEW.moderation IS DISTINCT FROM OLD.moderation) AND NEW.moderation IN ('approved','rejected') THEN
    INSERT INTO request_notifications(project,recipient,request_id,title,kind)
      VALUES(NEW.project,NEW.author,NEW.id,NEW.title,NEW.moderation);
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.development IS DISTINCT FROM OLD.development AND NEW.development IN ('in_progress','done') THEN
    INSERT INTO request_notifications(project,recipient,request_id,title,kind)
      VALUES(NEW.project,NEW.author,NEW.id,NEW.title,NEW.development);
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER request_changed AFTER INSERT OR UPDATE OF moderation,development ON requests
  FOR EACH ROW EXECUTE FUNCTION notify_request_change();

CREATE FUNCTION sync_request_card_progress() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE stage text;
BEGIN
  IF NEW.request_id IS NULL OR OLD.column_id = NEW.column_id THEN RETURN NEW; END IF;
  SELECT CASE
    WHEN lower(btrim(c.title)) IN ('en curso','in progress') THEN 'in_progress'
    WHEN c.position = (SELECT max(position) FROM board_columns WHERE project=NEW.project) THEN 'done'
    ELSE 'planned' END
  INTO stage FROM board_columns c WHERE (c.project,c.id)=(NEW.project,NEW.column_id);
  UPDATE requests SET development=stage,metadata_version=metadata_version+1
    WHERE (project,id)=(NEW.project,NEW.request_id) AND development IS DISTINCT FROM stage;
  RETURN NEW;
END;
$$;
CREATE TRIGGER request_card_moved AFTER UPDATE OF column_id ON board_cards
  FOR EACH ROW EXECUTE FUNCTION sync_request_card_progress();
