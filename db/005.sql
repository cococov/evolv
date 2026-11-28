ALTER TABLE projects
 ADD COLUMN feedback boolean NOT NULL DEFAULT true,
 ADD COLUMN comments boolean NOT NULL DEFAULT true,
 ADD COLUMN kanban boolean NOT NULL DEFAULT true,
 ADD COLUMN roadmap boolean NOT NULL DEFAULT true,
 ADD COLUMN board_shared boolean NOT NULL DEFAULT false,
 ADD COLUMN anonymous_feedback boolean NOT NULL DEFAULT false,
 ADD COLUMN submissions boolean NOT NULL DEFAULT true,
 ADD COLUMN review_requests boolean NOT NULL DEFAULT true,
 ADD COLUMN review_comments boolean NOT NULL DEFAULT true,
 ADD COLUMN locale text NOT NULL DEFAULT 'es' CHECK(locale IN ('es','en')),
 ADD COLUMN accent text NOT NULL DEFAULT '#205a43' CHECK(accent ~ '^#[A-Fa-f0-9]{6}$'),
 ADD COLUMN participation_limit integer NOT NULL DEFAULT 60 CHECK(participation_limit BETWEEN 1 AND 120),
 ADD COLUMN extra_origins text[] NOT NULL DEFAULT '{}',
 ADD COLUMN settings_version integer NOT NULL DEFAULT 0;
ALTER TABLE integrations ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(), ADD UNIQUE(project,id);
ALTER TABLE board_cards ADD COLUMN tags text[] NOT NULL DEFAULT '{}', ADD COLUMN public_title text;
ALTER TABLE requests ALTER COLUMN author DROP NOT NULL, ADD COLUMN tags text[] NOT NULL DEFAULT '{}',
 ADD COLUMN duplicate_of uuid, ADD FOREIGN KEY(project,duplicate_of) REFERENCES requests,
 ADD CONSTRAINT different_request CHECK(id<>duplicate_of);
CREATE TABLE feedback_items (
 project text NOT NULL REFERENCES projects, id uuid NOT NULL DEFAULT gen_random_uuid(), client_id uuid NOT NULL,
 author uuid, category text NOT NULL CHECK(category IN ('problem','idea','comment')),
 title text NOT NULL, description text NOT NULL, state text NOT NULL DEFAULT 'new' CHECK(state IN ('new','reviewed','archived')),
 request_id uuid, created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(project,id), UNIQUE(project,client_id), UNIQUE(project,request_id),
 FOREIGN KEY(project,author) REFERENCES identities, FOREIGN KEY(project,request_id) REFERENCES requests
);
CREATE TABLE request_comments (
 project text NOT NULL, id uuid NOT NULL DEFAULT gen_random_uuid(), request_id uuid NOT NULL, author uuid NOT NULL, client_id uuid NOT NULL,
 body text NOT NULL, moderation text NOT NULL CHECK(moderation IN ('pending','approved','rejected')), created timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(project,id), UNIQUE(project,author,client_id), FOREIGN KEY(project,request_id) REFERENCES requests, FOREIGN KEY(project,author) REFERENCES identities
);
CREATE TABLE roadmap_entries (
 project text NOT NULL REFERENCES projects, id uuid NOT NULL DEFAULT gen_random_uuid(), title text NOT NULL, description text NOT NULL,
 horizon text NOT NULL CHECK(horizon IN ('now','next','later')), published boolean NOT NULL DEFAULT false, version integer NOT NULL DEFAULT 0,
 request_id uuid, card_id uuid, created timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(project,id),
 FOREIGN KEY(project,request_id) REFERENCES requests, FOREIGN KEY(project,card_id) REFERENCES board_cards
);
CREATE INDEX feedback_inbox ON feedback_items(project,state,created DESC);
CREATE INDEX comment_thread ON request_comments(project,request_id,moderation,created);
CREATE INDEX roadmap_public ON roadmap_entries(project,published,horizon,created);
ALTER TABLE board_cards ADD COLUMN created timestamptz NOT NULL DEFAULT now();
