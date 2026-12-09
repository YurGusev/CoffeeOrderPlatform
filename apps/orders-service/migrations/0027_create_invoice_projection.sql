-- DEV-005 (#423 срез 3): owner-проекция «счёт → заказы» и группа «Без счёта».
-- Invoices остаётся единственным владельцем состава счёта; Orders хранит
-- производную read-модель по событию InvoiceOrderAllocationsChanged.v1/v2.
-- Полный replace-set по invoice_ref, версия источника монотонна, состояния
-- проекции (ready/lag/quarantine) живут в единственной status-строке.
-- Номер 0027: 0026 занят tombstone-удалением Draft-заказа (DEV-004).

CREATE TABLE orders.invoice_projection (
  invoice_ref varchar(30) PRIMARY KEY
    CHECK (invoice_ref ~ '^inv_[0-9A-HJKMNP-TV-Z]{26}$'),
  last_source_sequence bigint NOT NULL CHECK (last_source_sequence > 0),
  payload_hash char(64) NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  source_message_id text NOT NULL CHECK (source_message_id <> ''),
  allocation_count integer NOT NULL CHECK (allocation_count >= 0),
  received_at timestamptz NOT NULL
);

CREATE TABLE orders.invoice_projection_allocation (
  invoice_ref varchar(30) NOT NULL
    REFERENCES orders.invoice_projection(invoice_ref) ON DELETE CASCADE,
  allocation_ref varchar(30) NOT NULL
    CHECK (allocation_ref ~ '^alc_[0-9A-HJKMNP-TV-Z]{26}$'),
  order_ref varchar(30) NOT NULL CHECK (order_ref ~ '^ord_[0-9A-HJKMNP-TV-Z]{26}$'),
  order_item_ref varchar(30) NOT NULL
    CHECK (order_item_ref ~ '^itm_[0-9A-HJKMNP-TV-Z]{26}$'),
  quantity numeric(18, 3) NOT NULL CHECK (quantity > 0),
  allocated_minor bigint CHECK (allocated_minor IS NULL OR allocated_minor >= 0),
  currency char(3) NOT NULL CHECK (currency = 'RUB'),
  allocation_status varchar(16) NOT NULL
    CHECK (allocation_status IN ('Pending', 'Review', 'Applied')),
  PRIMARY KEY (invoice_ref, allocation_ref),
  UNIQUE (invoice_ref, order_ref, order_item_ref),
  CHECK (
    (allocation_status = 'Applied' AND allocated_minor IS NOT NULL)
    OR (allocation_status <> 'Applied' AND allocated_minor IS NULL)
  )
);

CREATE INDEX invoice_projection_allocation_order_idx
  ON orders.invoice_projection_allocation (order_ref, invoice_ref);

-- Одна строка набора: ready-факт, водяная метка и heartbeat цикла.
CREATE TABLE orders.invoice_projection_status (
  id boolean PRIMARY KEY DEFAULT true CHECK (id),
  dataset_ref text NOT NULL DEFAULT 'client-invoices-v1'
    CHECK (dataset_ref = 'client-invoices-v1'),
  ready boolean NOT NULL DEFAULT false,
  ready_sequence bigint CHECK (ready_sequence IS NULL OR ready_sequence > 0),
  ready_at timestamptz,
  last_applied_sequence bigint CHECK (last_applied_sequence IS NULL OR last_applied_sequence > 0),
  last_poll_at timestamptz,
  last_processed_at timestamptz,
  lag_messages bigint NOT NULL DEFAULT 0 CHECK (lag_messages >= 0),
  updated_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  CHECK (ready = false OR ready_sequence IS NOT NULL),
  CHECK (ready = false OR ready_at IS NOT NULL)
);

-- Версия источника не откатывается; тот же номер с другим содержимым — конфликт.
CREATE FUNCTION orders.guard_invoice_projection_revision() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'invoice projection state cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF NEW.invoice_ref IS DISTINCT FROM OLD.invoice_ref THEN
    RAISE EXCEPTION 'invoice projection invoice_ref is immutable' USING ERRCODE = '23514';
  END IF;
  IF NEW.last_source_sequence < OLD.last_source_sequence THEN
    RAISE EXCEPTION 'invoice projection revision regression' USING ERRCODE = '23514';
  END IF;
  IF NEW.last_source_sequence = OLD.last_source_sequence
     AND NEW.payload_hash IS DISTINCT FROM OLD.payload_hash THEN
    RAISE EXCEPTION 'invoice projection revision conflict' USING ERRCODE = '23514';
  END IF;
  IF NEW.received_at < OLD.received_at THEN
    RAISE EXCEPTION 'invoice projection received_at regression' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER invoice_projection_revision_guard
  BEFORE UPDATE OR DELETE ON orders.invoice_projection
  FOR EACH ROW EXECUTE FUNCTION orders.guard_invoice_projection_revision();

CREATE FUNCTION orders.reject_invoice_label_delete() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'invoice projection status is a singleton' USING ERRCODE = '23514';
END;
$$;

CREATE TRIGGER invoice_projection_status_guard
  BEFORE DELETE ON orders.invoice_projection_status
  FOR EACH ROW EXECUTE FUNCTION orders.reject_invoice_label_delete();

INSERT INTO orders.invoice_projection_status (id) VALUES (true);

-- Ветка invoice-роли не двигает заказ и не пишет outbox, поэтому отсутствующий
-- или удалённый заказ возвращает 0 строк: consumer завершает транзакцию.
CREATE OR REPLACE FUNCTION orders.write_card_projection(
  p_order_ref text,
  p_aroma jsonb DEFAULT NULL
)
RETURNS TABLE(projection_version bigint, material_change boolean, snapshot jsonb)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  core orders.orders%ROWTYPE;
  previous orders.order_aroma_projections%ROWTYPE;
  candidate orders.order_aroma_projections%ROWTYPE;
  has_previous boolean;
  next_version bigint;
  ignored text[] := ARRAY['projection_version','updated_at','source_message_id'];
BEGIN
  -- Definer равен владельцу миграций; runtime caller не может выбрать чужой путь.
  IF (p_aroma IS NULL
      AND session_user NOT IN ('coffee_orders_service_rw','coffee_orders_invoice_rw',current_user))
     OR (p_aroma IS NOT NULL
      AND session_user NOT IN ('coffee_orders_prepare_rw',current_user)) THEN
    RAISE EXCEPTION 'caller cannot advance this Card projection' USING ERRCODE = '42501';
  END IF;
  SELECT * INTO core FROM orders.orders WHERE order_ref=p_order_ref FOR UPDATE;
  IF NOT FOUND THEN
    IF p_aroma IS NULL AND session_user = 'coffee_orders_invoice_rw' THEN
      RETURN;
    END IF;
    RAISE EXCEPTION 'Order does not exist' USING ERRCODE = '23503';
  END IF;
  IF core.deleted_at IS NOT NULL AND p_aroma IS NULL
     AND session_user = 'coffee_orders_invoice_rw' THEN
    RETURN;
  END IF;
  IF p_aroma IS NULL THEN
    UPDATE orders.orders AS current SET projection_version=current.projection_version+1
      WHERE current.order_ref=p_order_ref RETURNING current.projection_version INTO next_version;
    RETURN QUERY SELECT next_version,true,NULL::jsonb;
    RETURN;
  END IF;
  IF core.status <> 'Confirmed' OR jsonb_typeof(p_aroma) IS DISTINCT FROM 'object'
     OR p_aroma->>'order_ref' IS DISTINCT FROM p_order_ref
     OR p_aroma ?| ARRAY['projection_version','updated_at']
     OR p_aroma - ARRAY['order_ref','cart_scope_ref','desired_revision','desired_hash','observed_revision',
       'observed_cart_fingerprint','verified_desired_revision','verified_desired_hash','verified_observed_revision',
       'verified_cart_fingerprint','attempt_ref','verified_attempt_ref','fence_epoch','state','blocker_codes',
       'last_observed_at','source_message_id'] <> '{}'::jsonb THEN
    RAISE EXCEPTION 'invalid material Card projection' USING ERRCODE = '23514';
  END IF;
  candidate := jsonb_populate_record(NULL::orders.order_aroma_projections,p_aroma);
  SELECT * INTO previous FROM orders.order_aroma_projections WHERE order_ref=p_order_ref FOR UPDATE;
  has_previous := FOUND;
  IF has_previous AND (to_jsonb(previous)-ignored) IS NOT DISTINCT FROM (to_jsonb(candidate)-ignored) THEN
    RETURN QUERY SELECT core.projection_version,false,to_jsonb(previous);
    RETURN;
  END IF;
  UPDATE orders.orders AS current SET projection_version=current.projection_version+1
    WHERE current.order_ref=p_order_ref RETURNING current.projection_version INTO next_version;
  candidate.projection_version := next_version;
  candidate.updated_at := transaction_timestamp();
  INSERT INTO orders.order_aroma_projections SELECT (candidate).*
  ON CONFLICT(order_ref) DO UPDATE SET
    cart_scope_ref=EXCLUDED.cart_scope_ref,projection_version=EXCLUDED.projection_version,
    desired_revision=EXCLUDED.desired_revision,desired_hash=EXCLUDED.desired_hash,
    observed_revision=EXCLUDED.observed_revision,observed_cart_fingerprint=EXCLUDED.observed_cart_fingerprint,
    verified_desired_revision=EXCLUDED.verified_desired_revision,verified_desired_hash=EXCLUDED.verified_desired_hash,
    verified_observed_revision=EXCLUDED.verified_observed_revision,verified_cart_fingerprint=EXCLUDED.verified_cart_fingerprint,
    attempt_ref=EXCLUDED.attempt_ref,verified_attempt_ref=EXCLUDED.verified_attempt_ref,fence_epoch=EXCLUDED.fence_epoch,
    state=EXCLUDED.state,blocker_codes=EXCLUDED.blocker_codes,last_observed_at=EXCLUDED.last_observed_at,
    updated_at=EXCLUDED.updated_at,source_message_id=EXCLUDED.source_message_id;
  RETURN QUERY SELECT next_version,true,to_jsonb(candidate);
END;
$$;

REVOKE ALL ON TABLE orders.invoice_projection,
  orders.invoice_projection_allocation,
  orders.invoice_projection_status FROM PUBLIC;
REVOKE ALL ON FUNCTION orders.guard_invoice_projection_revision(),
  orders.reject_invoice_label_delete() FROM PUBLIC;

-- Активация ready-факта — явный шаг после backfill (p6), не consumer:
-- функция принимает только водяную метку, уже применённую потребителем.
CREATE FUNCTION orders.activate_invoice_projection(p_source_sequence bigint)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  applied bigint;
BEGIN
  IF p_source_sequence IS NULL OR p_source_sequence <= 0 THEN
    RAISE EXCEPTION 'invoice projection activation requires positive sequence'
      USING ERRCODE = '23514';
  END IF;
  SELECT last_applied_sequence INTO applied
    FROM orders.invoice_projection_status WHERE id FOR UPDATE;
  IF COALESCE(applied, 0) < p_source_sequence THEN
    RAISE EXCEPTION 'invoice projection activation watermark is ahead of applied sequence'
      USING ERRCODE = '23514';
  END IF;
  UPDATE orders.invoice_projection_status
     SET ready = true,
         ready_sequence = p_source_sequence,
         ready_at = transaction_timestamp(),
         updated_at = transaction_timestamp()
   WHERE id;
END;
$$;

-- Откат: снять ready-факт перед остановкой producer/backfill.
CREATE FUNCTION orders.deactivate_invoice_projection()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER
SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE orders.invoice_projection_status
     SET ready = false, ready_sequence = NULL, ready_at = NULL,
         updated_at = transaction_timestamp()
   WHERE id;
END;
$$;

-- Владелец функций (migrator) сохраняет EXECUTE неявно; PUBLIC — нет.
REVOKE ALL ON FUNCTION orders.activate_invoice_projection(bigint),
  orders.deactivate_invoice_projection() FROM PUBLIC;

GRANT EXECUTE ON FUNCTION orders.write_card_projection(text,jsonb)
  TO coffee_orders_service_rw,coffee_orders_prepare_rw,coffee_orders_invoice_rw;

-- HTTP-чтение реестра: производные строки и состав видны только на чтение.
GRANT SELECT ON TABLE orders.invoice_projection,
  orders.invoice_projection_allocation,
  orders.invoice_projection_status TO coffee_orders_service_rw;
-- HTTP-гейт читает карантин consumer-группы, чтобы не отдавать устаревшие данные.
GRANT SELECT ON TABLE orders.inbox_quarantine TO coffee_orders_service_rw;

-- Consumer: единственный писатель проекции; orders.orders напрямую не меняет.
GRANT USAGE ON SCHEMA orders TO coffee_orders_invoice_rw;
GRANT SELECT,INSERT,UPDATE ON TABLE orders.invoice_projection,
  orders.invoice_projection_status TO coffee_orders_invoice_rw;
GRANT SELECT,INSERT,DELETE ON TABLE orders.invoice_projection_allocation
  TO coffee_orders_invoice_rw;
GRANT SELECT,INSERT,UPDATE ON TABLE orders.inbox_messages TO coffee_orders_invoice_rw;
GRANT SELECT,INSERT ON TABLE orders.inbox_quarantine TO coffee_orders_invoice_rw;
GRANT SELECT,INSERT,UPDATE ON TABLE orders.outbox_messages TO coffee_orders_invoice_rw;
