CREATE TABLE board_images (
  project text NOT NULL REFERENCES projects ON DELETE CASCADE,
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  field text NOT NULL CHECK (field IN ('description','plan')),
  card_id uuid,
  author uuid NOT NULL REFERENCES admins,
  expires_at timestamptz DEFAULT now() + interval '24 hours',
  width int NOT NULL CHECK (width BETWEEN 1 AND 8192),
  height int NOT NULL CHECK (height BETWEEN 1 AND 8192),
  content bytea NOT NULL,
  PRIMARY KEY (project,id),
  FOREIGN KEY (project,card_id) REFERENCES board_cards ON DELETE CASCADE,
  CHECK (expires_at IS NOT NULL OR card_id IS NOT NULL)
);
CREATE INDEX board_images_card ON board_images(project,card_id);
CREATE INDEX board_images_expiry ON board_images(expires_at) WHERE expires_at IS NOT NULL;
