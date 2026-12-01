-- Operator catalog lists orders newest first with orderRef as the unique
-- secondary key. The index matches the keyset predicate and ordering.
CREATE INDEX orders_created_order_idx
  ON orders.orders (created_at DESC, order_ref DESC);
