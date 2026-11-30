-- Direct sales: book files, orders (PayFast / Yoco), order audit trail, password resets.

CREATE TABLE book_files (
  kind         text PRIMARY KEY CHECK (kind IN ('pdf', 'epub')),
  filename     text NOT NULL,
  mime_type    text NOT NULL,
  byte_size    integer NOT NULL CHECK (byte_size > 0),
  sha256       bytea NOT NULL,
  data         bytea NOT NULL,
  uploaded_by  bigint REFERENCES admin_users (id) ON DELETE SET NULL,
  uploaded_at  timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE orders (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  reference           text NOT NULL UNIQUE,
  email               text NOT NULL CHECK (email = lower(email) AND email LIKE '%_@_%'),
  name                text NOT NULL DEFAULT '',
  amount_cents        integer NOT NULL CHECK (amount_cents > 0),
  currency            text NOT NULL DEFAULT 'ZAR' CHECK (currency = 'ZAR'),
  gateway             text NOT NULL CHECK (gateway IN ('payfast', 'yoco')),
  gateway_mode        text NOT NULL CHECK (gateway_mode IN ('test', 'live')),
  status              text NOT NULL DEFAULT 'pending'
                        CHECK (status IN ('pending', 'paid', 'failed', 'cancelled', 'refunded')),
  gateway_ref         text,          -- Yoco checkout id
  gateway_payment_id  text,          -- PayFast pf_payment_id / Yoco payment id
  -- Access key for the order/download pages: looked up by hash; kept
  -- encrypted so the same link can be emailed again.
  access_hash         bytea NOT NULL UNIQUE,
  access_key_enc      text NOT NULL,
  download_limit      integer NOT NULL CHECK (download_limit > 0),
  downloads_used      integer NOT NULL DEFAULT 0 CHECK (downloads_used >= 0),
  expires_at          timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  paid_at             timestamptz,
  email_sent_at       timestamptz,
  email_error         text,
  flag                text,          -- set when a payment check needs a human look
  last_checked_at     timestamptz,
  CONSTRAINT orders_paid_has_date CHECK (status <> 'paid' OR (paid_at IS NOT NULL AND expires_at IS NOT NULL))
);
CREATE INDEX orders_created_idx ON orders (created_at DESC);
CREATE INDEX orders_status_idx ON orders (status, created_at DESC);
CREATE UNIQUE INDEX orders_gateway_ref_key ON orders (gateway, gateway_ref) WHERE gateway_ref IS NOT NULL;
CREATE INDEX orders_email_idx ON orders (email);

CREATE TABLE order_events (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  order_id   uuid NOT NULL REFERENCES orders (id) ON DELETE CASCADE,
  at         timestamptz NOT NULL DEFAULT now(),
  kind       text NOT NULL,
  detail     text NOT NULL DEFAULT ''
);
CREATE INDEX order_events_order_idx ON order_events (order_id, at);

CREATE TABLE password_resets (
  token_hash  bytea PRIMARY KEY,
  admin_id    bigint NOT NULL REFERENCES admin_users (id) ON DELETE CASCADE,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
CREATE INDEX password_resets_admin_idx ON password_resets (admin_id);

ALTER TABLE analytics_events DROP CONSTRAINT analytics_events_type_check;
ALTER TABLE analytics_events ADD CONSTRAINT analytics_events_type_check
  CHECK (type IN ('read', 'buy_click', 'donate_click', 'outbound_click', 'checkout_start'));
