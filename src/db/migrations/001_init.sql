-- Core schema: admins, sessions, posts, media, settings, launch checklist, analytics.

CREATE TABLE admin_users (
  id                    bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email                 text NOT NULL,
  name                  text NOT NULL DEFAULT '',
  password_hash         text NOT NULL,
  must_change_password  boolean NOT NULL DEFAULT false,
  created_at            timestamptz NOT NULL DEFAULT now(),
  updated_at            timestamptz NOT NULL DEFAULT now(),
  last_login_at         timestamptz,
  CONSTRAINT admin_users_email_format CHECK (email = lower(email) AND email LIKE '%_@_%')
);
CREATE UNIQUE INDEX admin_users_email_key ON admin_users (email);

-- Session store used by connect-pg-simple (its documented table layout).
CREATE TABLE user_sessions (
  sid     varchar NOT NULL PRIMARY KEY,
  sess    json NOT NULL,
  expire  timestamp(6) NOT NULL
);
CREATE INDEX user_sessions_expire_idx ON user_sessions (expire);

CREATE TABLE media (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  mime_type   text NOT NULL CHECK (mime_type IN ('image/webp')),
  width       integer NOT NULL CHECK (width > 0),
  height      integer NOT NULL CHECK (height > 0),
  byte_size   integer NOT NULL CHECK (byte_size > 0),
  data        bytea NOT NULL,
  alt_text    text NOT NULL DEFAULT '',
  created_by  bigint REFERENCES admin_users (id) ON DELETE SET NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX media_created_at_idx ON media (created_at DESC);

CREATE TABLE posts (
  id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  slug            text NOT NULL,
  title           text NOT NULL,
  excerpt         text NOT NULL DEFAULT '',
  body_md         text NOT NULL DEFAULT '',
  book_reference  text NOT NULL DEFAULT '',
  cover_media_id  uuid REFERENCES media (id) ON DELETE SET NULL,
  cover_alt       text NOT NULL DEFAULT '',
  status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published')),
  published_at    timestamptz,
  created_by      bigint REFERENCES admin_users (id) ON DELETE SET NULL,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT posts_slug_format CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(slug) <= 100),
  CONSTRAINT posts_published_has_date CHECK (status = 'draft' OR published_at IS NOT NULL)
);
CREATE UNIQUE INDEX posts_slug_key ON posts (slug);
CREATE INDEX posts_published_idx ON posts (published_at DESC) WHERE status = 'published';

CREATE TABLE settings (
  key         text PRIMARY KEY,
  value       jsonb NOT NULL,
  updated_by  bigint REFERENCES admin_users (id) ON DELETE SET NULL,
  updated_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE launch_checklist (
  key       text PRIMARY KEY,
  done      boolean NOT NULL DEFAULT false,
  done_by   bigint REFERENCES admin_users (id) ON DELETE SET NULL,
  done_at   timestamptz
);

-- Cookie-free analytics. No IP addresses are stored. visitor_hash is
-- sha256(daily_salt || ip || user agent); salts are deleted after a day,
-- so hashes cannot be linked across days or reversed.
CREATE TABLE analytics_salts (
  day   date PRIMARY KEY,
  salt  bytea NOT NULL
);

CREATE TABLE page_views (
  id             bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at    timestamptz NOT NULL DEFAULT now(),
  path           text NOT NULL,
  post_id        bigint REFERENCES posts (id) ON DELETE SET NULL,
  referrer_host  text,
  device         text NOT NULL CHECK (device IN ('mobile', 'tablet', 'desktop')),
  visitor_hash   bytea NOT NULL
);
CREATE INDEX page_views_occurred_at_idx ON page_views (occurred_at);
CREATE INDEX page_views_post_idx ON page_views (post_id, occurred_at) WHERE post_id IS NOT NULL;

CREATE TABLE analytics_events (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  occurred_at   timestamptz NOT NULL DEFAULT now(),
  type          text NOT NULL CHECK (type IN ('read', 'buy_click', 'donate_click', 'outbound_click')),
  path          text NOT NULL,
  post_id       bigint REFERENCES posts (id) ON DELETE SET NULL,
  target        text,
  visitor_hash  bytea NOT NULL
);
CREATE INDEX analytics_events_type_time_idx ON analytics_events (type, occurred_at);
