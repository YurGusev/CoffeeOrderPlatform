-- DEV-004 (#423): tombstone удаления Draft-заказа.
-- Подтверждённый заказ остаётся durable-записью; физический DELETE запрещён (0024).
-- Tombstone терминален: items/history сохраняются, status остаётся Draft, version +1.

ALTER TABLE orders.orders
  ADD COLUMN deleted_at timestamptz,
  ADD COLUMN deleted_by_actor_ref varchar(128),
  ADD COLUMN deletion_reason varchar(500),
  ADD CONSTRAINT orders_deletion_all_or_none CHECK (
    (deleted_at IS NULL AND deleted_by_actor_ref IS NULL AND deletion_reason IS NULL)
    OR (deleted_at IS NOT NULL AND deleted_by_actor_ref IS NOT NULL AND deletion_reason IS NOT NULL)
  ),
  ADD CONSTRAINT orders_deleted_actor_nonempty CHECK (
    deleted_by_actor_ref IS NULL OR deleted_by_actor_ref <> ''
  ),
  ADD CONSTRAINT orders_deletion_reason_length CHECK (
    deletion_reason IS NULL OR length(deletion_reason) BETWEEN 1 AND 500
  );

-- Терминальность tombstone и запрет вернуть удалённый Draft в оборот.
CREATE OR REPLACE FUNCTION orders.guard_order_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.status <> 'Draft' OR OLD.deleted_at IS NOT NULL THEN
      RAISE EXCEPTION 'only an active Draft order may be deleted' USING ERRCODE = '23514';
    END IF;
    RETURN OLD;
  END IF;

  IF OLD.deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'deleted order is terminal' USING ERRCODE = '23514';
  END IF;

  IF NEW.deleted_at IS NOT NULL THEN
    IF OLD.status <> 'Draft'
       OR NEW.order_ref IS DISTINCT FROM OLD.order_ref
       OR NEW.status IS DISTINCT FROM OLD.status
       OR NEW.version IS DISTINCT FROM OLD.version + 1
       OR NEW.customer_ref IS DISTINCT FROM OLD.customer_ref
       OR NEW.customer_version IS DISTINCT FROM OLD.customer_version
       OR NEW.customer_display_name IS DISTINCT FROM OLD.customer_display_name
       OR NEW.customer_state IS DISTINCT FROM OLD.customer_state
       OR NEW.customer_state_proof_hash IS DISTINCT FROM OLD.customer_state_proof_hash
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.created_by_actor_ref IS DISTINCT FROM OLD.created_by_actor_ref THEN
      RAISE EXCEPTION 'invalid Draft order tombstone' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.deleted_by_actor_ref IS NOT NULL OR NEW.deletion_reason IS NOT NULL THEN
    RAISE EXCEPTION 'order deletion facts require deleted_at' USING ERRCODE = '23514';
  END IF;

  IF OLD.status = 'Confirmed' THEN
    IF NEW.order_ref IS DISTINCT FROM OLD.order_ref
       OR NEW.status IS DISTINCT FROM OLD.status
       OR (NEW.version IS DISTINCT FROM OLD.version AND NEW.version <> OLD.version + 1)
       OR NEW.customer_ref IS DISTINCT FROM OLD.customer_ref
       OR NEW.customer_version IS DISTINCT FROM OLD.customer_version
       OR NEW.customer_display_name IS DISTINCT FROM OLD.customer_display_name
       OR NEW.customer_state IS DISTINCT FROM OLD.customer_state
       OR NEW.customer_state_proof_hash IS DISTINCT FROM OLD.customer_state_proof_hash
       OR NEW.currency IS DISTINCT FROM OLD.currency
       OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
       OR NEW.created_at IS DISTINCT FROM OLD.created_at
       OR NEW.created_by_actor_ref IS DISTINCT FROM OLD.created_by_actor_ref THEN
      RAISE EXCEPTION 'confirmed order snapshot is immutable' USING ERRCODE = '23514';
    END IF;
  ELSIF NEW.status NOT IN ('Draft', 'Confirmed') THEN
    RAISE EXCEPTION 'invalid order status transition' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION orders.guard_order_mutation() FROM PUBLIC;

-- Позиции удалённого Draft больше нельзя менять.
CREATE OR REPLACE FUNCTION orders.enforce_draft_item_mutation() RETURNS trigger
LANGUAGE plpgsql AS $$
DECLARE
  target_order_ref varchar(30);
  target_status varchar(16);
  target_deleted_at timestamptz;
BEGIN
  target_order_ref := CASE WHEN TG_OP = 'DELETE' THEN OLD.order_ref ELSE NEW.order_ref END;
  SELECT status, deleted_at INTO target_status, target_deleted_at
    FROM orders.orders WHERE order_ref = target_order_ref FOR UPDATE;
  IF target_status IS DISTINCT FROM 'Draft' OR target_deleted_at IS NOT NULL THEN
    RAISE EXCEPTION 'order items may only be mutated while parent order is Draft'
      USING ERRCODE = '23514';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF NEW.order_ref IS DISTINCT FROM OLD.order_ref THEN
      RAISE EXCEPTION 'order item cannot move between orders' USING ERRCODE = '23514';
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN
    RETURN OLD;
  END IF;
  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION orders.enforce_draft_item_mutation() FROM PUBLIC;

-- Расширяем закрытый список событий истории одним терминальным событием.
-- CHECK пересоздаются точечно: composite-проверка item_ref из 0003 остаётся обязательной.
ALTER TABLE orders.order_history
  DROP CONSTRAINT IF EXISTS order_history_event_type_check,
  DROP CONSTRAINT IF EXISTS order_history_check;

ALTER TABLE orders.order_history
  ADD CONSTRAINT order_history_event_type_check CHECK (
    event_type IN ('DraftCreated', 'ItemUpserted', 'ItemRemoved', 'OrderConfirmed', 'ReconciliationRequested', 'OrderDeleted')
  ),
  ADD CONSTRAINT order_history_event_item_ref_check CHECK (
    (event_type IN ('ItemUpserted', 'ItemRemoved') AND item_ref IS NOT NULL)
    OR (event_type NOT IN ('ItemUpserted', 'ItemRemoved') AND item_ref IS NULL)
  );

-- Точечная колоночная выдача: runtime может писать только tombstone-факты.
GRANT UPDATE(deleted_at, deleted_by_actor_ref, deletion_reason)
  ON TABLE orders.orders TO coffee_orders_service_rw;
