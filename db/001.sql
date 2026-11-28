CREATE TABLE projects (
  key text PRIMARY KEY, name text NOT NULL, origin text NOT NULL,
  requests boolean NOT NULL DEFAULT true, voting boolean NOT NULL DEFAULT true, public_read boolean NOT NULL DEFAULT false
);
CREATE TABLE admins (id uuid PRIMARY KEY DEFAULT gen_random_uuid(), login text UNIQUE NOT NULL, digest text NOT NULL, owner boolean NOT NULL DEFAULT false);
CREATE TABLE members (project text REFERENCES projects, admin uuid REFERENCES admins, role text NOT NULL CHECK(role IN ('admin','collaborator','reader')), PRIMARY KEY(project,admin));
CREATE TABLE integrations (digest text PRIMARY KEY, project text NOT NULL REFERENCES projects, source text NOT NULL, revoked boolean NOT NULL DEFAULT false, UNIQUE(project,digest));
CREATE TABLE identities (project text REFERENCES projects, id uuid DEFAULT gen_random_uuid(), source text NOT NULL, subject text NOT NULL, PRIMARY KEY(project,id), UNIQUE(project,source,subject));
CREATE TABLE participant_sessions (digest text PRIMARY KEY, project text NOT NULL, identity uuid NOT NULL, integration text NOT NULL, expires timestamptz NOT NULL, FOREIGN KEY(project,identity) REFERENCES identities, FOREIGN KEY(project,integration) REFERENCES integrations(project,digest));
CREATE TABLE admin_sessions (digest text PRIMARY KEY, admin uuid NOT NULL REFERENCES admins, expires timestamptz NOT NULL);
CREATE TABLE requests (project text REFERENCES projects, id uuid DEFAULT gen_random_uuid(), author uuid NOT NULL, client_id uuid NOT NULL, title text NOT NULL, description text NOT NULL, moderation text NOT NULL DEFAULT 'pending' CHECK(moderation IN ('pending','approved','rejected')), development text NOT NULL DEFAULT 'backlog', created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(project,id), UNIQUE(project,author,client_id), FOREIGN KEY(project,author) REFERENCES identities);
CREATE INDEX requests_queue ON requests(project,moderation,created DESC);
CREATE TABLE votes (project text NOT NULL, request uuid NOT NULL, identity uuid NOT NULL, PRIMARY KEY(project,request,identity), FOREIGN KEY(project,request) REFERENCES requests, FOREIGN KEY(project,identity) REFERENCES identities);
CREATE TABLE audit (id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, project text NOT NULL REFERENCES projects, admin uuid NOT NULL REFERENCES admins, action text NOT NULL, resource uuid, created timestamptz NOT NULL DEFAULT now());
