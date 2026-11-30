-- Manual EFT (bank transfer): approved by the owner once the money reflects.
ALTER TABLE orders DROP CONSTRAINT orders_gateway_check;
ALTER TABLE orders ADD CONSTRAINT orders_gateway_check CHECK (gateway IN ('payfast', 'yoco', 'eft'));
CREATE INDEX orders_eft_pending_idx ON orders (created_at) WHERE gateway = 'eft' AND status = 'pending';
