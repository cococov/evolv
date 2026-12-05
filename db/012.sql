ALTER TABLE board_columns ADD COLUMN workflow_stage text CHECK (
  workflow_stage IN ('ideas','backlog','refinement','in_progress','in_review','done','discarded')
);
ALTER TABLE board_cards
  ADD COLUMN implementation_plan text NOT NULL DEFAULT '',
  ADD COLUMN implementation_result text NOT NULL DEFAULT '',
  ADD COLUMN plan_approved boolean NOT NULL DEFAULT false;

WITH candidates AS (
  SELECT project,id,position,CASE lower(btrim(title))
    WHEN 'ideas' THEN 'ideas'
    WHEN 'pendiente' THEN 'backlog'
    WHEN 'backlog' THEN 'backlog'
    WHEN 'refinamiento' THEN 'refinement'
    WHEN 'refinement' THEN 'refinement'
    WHEN 'en curso' THEN 'in_progress'
    WHEN 'in progress' THEN 'in_progress'
    WHEN 'en revisión' THEN 'in_review'
    WHEN 'en revision' THEN 'in_review'
    WHEN 'in review' THEN 'in_review'
    WHEN 'hecho' THEN 'done'
    WHEN 'terminado' THEN 'done'
    WHEN 'done' THEN 'done'
    WHEN 'descartado' THEN 'discarded'
    WHEN 'discarded' THEN 'discarded'
  END AS stage FROM board_columns
), ranked AS (
  SELECT *,row_number() OVER (PARTITION BY project,stage ORDER BY position) AS rank
  FROM candidates WHERE stage IS NOT NULL
)
UPDATE board_columns c SET workflow_stage=r.stage FROM ranked r
  WHERE (c.project,c.id)=(r.project,r.id) AND r.rank=1;

-- Keep the former completion column on legacy boards whose last lane is unclassified.
UPDATE board_columns c SET workflow_stage='done'
  WHERE c.workflow_stage IS NULL
    AND c.position=(SELECT max(l.position) FROM board_columns l WHERE l.project=c.project)
    AND NOT EXISTS (SELECT FROM board_columns d WHERE d.project=c.project AND d.workflow_stage='done');

CREATE UNIQUE INDEX board_workflow_stage ON board_columns(project,workflow_stage)
  WHERE workflow_stage IS NOT NULL;

-- Start the ideas inbox on boards that already opted in by adding Refinamiento.
WITH missing AS (
  SELECT r.project,min(c.position) AS first_position
  FROM board_columns r JOIN board_columns c ON c.project=r.project
  WHERE r.workflow_stage='refinement'
    AND NOT EXISTS (SELECT FROM board_columns i WHERE i.project=r.project AND i.workflow_stage='ideas')
  GROUP BY r.project
)
INSERT INTO board_columns(project,title,color,position,workflow_stage)
  SELECT project,'Ideas','slate',first_position-1,'ideas' FROM missing;

CREATE OR REPLACE FUNCTION seed_board_columns(project_key text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO board_columns(project,position,title,color,workflow_stage) VALUES
    (project_key,0,'Pendiente','slate','backlog'), (project_key,1,'En curso','amber','in_progress'),
    (project_key,2,'En revisión','violet','in_review'), (project_key,3,'Hecho','green','done');
$$;

CREATE FUNCTION board_request_development(stage text) RETURNS text
LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE stage
    WHEN 'ideas' THEN 'backlog'
    WHEN 'discarded' THEN 'backlog'
    WHEN 'in_progress' THEN 'in_progress'
    WHEN 'in_review' THEN 'in_review'
    WHEN 'done' THEN 'done'
    ELSE 'planned' END
$$;

CREATE OR REPLACE FUNCTION sync_request_card_progress() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.request_id IS NULL OR (TG_OP = 'UPDATE' AND OLD.column_id=NEW.column_id) THEN RETURN NEW; END IF;
  UPDATE requests r SET development=board_request_development(c.workflow_stage),metadata_version=r.metadata_version+1
    FROM board_columns c WHERE (c.project,c.id)=(NEW.project,NEW.column_id)
      AND (r.project,r.id)=(NEW.project,NEW.request_id)
      AND r.development IS DISTINCT FROM board_request_development(c.workflow_stage);
  RETURN NEW;
END;
$$;

ALTER TABLE requests DISABLE TRIGGER request_changed;
UPDATE requests r SET development=board_request_development(c.workflow_stage),metadata_version=r.metadata_version+1
  FROM board_cards b JOIN board_columns c ON (c.project,c.id)=(b.project,b.column_id)
  WHERE (r.project,r.id)=(b.project,b.request_id)
    AND r.development IS DISTINCT FROM board_request_development(c.workflow_stage);
ALTER TABLE requests ENABLE TRIGGER request_changed;

CREATE FUNCTION sync_request_column_progress() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  UPDATE requests r SET development=board_request_development(NEW.workflow_stage),metadata_version=r.metadata_version+1
    FROM board_cards b WHERE (b.project,b.column_id)=(NEW.project,NEW.id)
      AND (r.project,r.id)=(b.project,b.request_id)
      AND r.development IS DISTINCT FROM board_request_development(NEW.workflow_stage);
  RETURN NEW;
END;
$$;

CREATE TRIGGER request_column_stage_changed AFTER UPDATE OF workflow_stage ON board_columns
  FOR EACH ROW WHEN (OLD.workflow_stage IS DISTINCT FROM NEW.workflow_stage)
  EXECUTE FUNCTION sync_request_column_progress();
