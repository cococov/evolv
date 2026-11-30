CREATE TABLE project_tags (
  project text NOT NULL REFERENCES projects ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 32),
  color text NOT NULL DEFAULT 'slate' CHECK (color IN ('slate','amber','violet','green','blue','red')),
  PRIMARY KEY (project,id)
);
CREATE UNIQUE INDEX project_tags_name ON project_tags(project,lower(name));

CREATE FUNCTION seed_project_tags(project_key text) RETURNS void LANGUAGE sql AS $$
  INSERT INTO project_tags(project,name,color) VALUES
    (project_key,'feature','green'), (project_key,'doc','blue'),
    (project_key,'spike','amber'), (project_key,'fix','red'),
    (project_key,'chore','violet');
$$;
SELECT seed_project_tags(key) FROM projects;

INSERT INTO project_tags(project,name)
SELECT DISTINCT ON (project,lower(name)) project,name
FROM (
  SELECT project,btrim(unnest(tags)) AS name FROM board_cards
  UNION ALL
  SELECT project,btrim(unnest(tags)) AS name FROM requests
) existing
WHERE name <> ''
ORDER BY project,lower(name),name COLLATE "C"
ON CONFLICT (project,lower(name)) DO NOTHING;

CREATE FUNCTION initialize_project_tags() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM seed_project_tags(NEW.key);
  RETURN NEW;
END;
$$;
CREATE TRIGGER initialize_tags AFTER INSERT ON projects
  FOR EACH ROW EXECUTE FUNCTION initialize_project_tags();
