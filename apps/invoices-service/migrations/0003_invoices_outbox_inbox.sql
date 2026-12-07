-- Inboxes и Outbox принадлежат владельцу invoices: одна транзакция с бизнес-фактом.
CREATE TABLE invoices.outbox_messages (
  message_id text PRIMARY KEY CHECK (message_id <> ''),
  message_type text NOT NULL CHECK (message_type <> ''),
  topic text NOT NULL CHECK (topic <> ''),
  aggregate_ref varchar(30) NOT NULL
    REFERENCES invoices.invoices(invoice_ref) ON DELETE RESTRICT,
  aggregate_sequence bigint NOT NULL CHECK (aggregate_sequence > 0),
  owner_version text NOT NULL CHECK (owner_version <> ''),
  partition_key text NOT NULL CHECK (partition_key <> ''),
  schema_version text NOT NULL CHECK (schema_version <> ''),
  envelope_bytes bytea NOT NULL CHECK (octet_length(envelope_bytes) > 0),
  envelope_hash char(64) NOT NULL CHECK (envelope_hash ~ '^[0-9a-f]{64}$'),
  envelope jsonb NOT NULL,
  payload jsonb NOT NULL,
  payload_hash char(64) NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  occurred_at timestamptz NOT NULL,
  correlation_id text NOT NULL CHECK (correlation_id <> ''),
  causation_id text,
  traceparent text NOT NULL CHECK (traceparent <> ''),
  state varchar(16) NOT NULL DEFAULT 'Pending'
    CHECK (state IN ('Pending', 'Publishing', 'Published', 'Quarantined')),
  lease_owner varchar(128) NOT NULL DEFAULT '',
  lease_token bigint NOT NULL DEFAULT 0 CHECK (lease_token >= 0),
  lease_until timestamptz NOT NULL,
  attempt integer NOT NULL DEFAULT 0 CHECK (attempt >= 0),
  next_attempt_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  last_error text CHECK (last_error IS NULL OR length(last_error) <= 512),
  published_at timestamptz,
  quarantined_at timestamptz,
  UNIQUE (aggregate_ref, aggregate_sequence),
  UNIQUE (message_type, aggregate_ref, owner_version),
  CHECK (envelope ->> 'envelopeVersion' = '1'),
  CHECK (envelope ->> 'messageId' = message_id),
  CHECK (envelope ->> 'messageType' = message_type),
  CHECK (envelope ->> 'occurredAt' IS NOT NULL),
  CHECK (envelope ->> 'correlationId' = correlation_id),
  CHECK (envelope ->> 'traceparent' = traceparent),
  CHECK (envelope -> 'payload' = payload),
  CHECK (envelope #>> '{aggregate,ref}' = aggregate_ref),
  CHECK (envelope #>> '{aggregate,version}' = owner_version),
  CHECK ((state IN ('Pending', 'Publishing') AND published_at IS NULL AND quarantined_at IS NULL)
    OR (state = 'Published' AND published_at IS NOT NULL AND quarantined_at IS NULL)
    OR (state = 'Quarantined' AND published_at IS NULL AND quarantined_at IS NOT NULL)),
  CHECK ((state = 'Pending' AND lease_owner = '')
    OR (state IN ('Publishing', 'Published', 'Quarantined')))
);
CREATE INDEX invoices_outbox_claim_idx
  ON invoices.outbox_messages (next_attempt_at, aggregate_ref, aggregate_sequence, message_id)
  WHERE state IN ('Pending', 'Publishing');
CREATE INDEX invoices_outbox_unpublished_aggregate_idx
  ON invoices.outbox_messages (aggregate_ref, aggregate_sequence)
  WHERE state <> 'Published';
CREATE FUNCTION invoices.guard_outbox_update() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'outbox messages cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF NEW.message_id IS DISTINCT FROM OLD.message_id
     OR NEW.message_type IS DISTINCT FROM OLD.message_type
     OR NEW.topic IS DISTINCT FROM OLD.topic
     OR NEW.aggregate_ref IS DISTINCT FROM OLD.aggregate_ref
     OR NEW.aggregate_sequence IS DISTINCT FROM OLD.aggregate_sequence
     OR NEW.owner_version IS DISTINCT FROM OLD.owner_version
     OR NEW.partition_key IS DISTINCT FROM OLD.partition_key
     OR NEW.schema_version IS DISTINCT FROM OLD.schema_version
     OR NEW.envelope_bytes IS DISTINCT FROM OLD.envelope_bytes
     OR NEW.envelope_hash IS DISTINCT FROM OLD.envelope_hash
     OR NEW.envelope IS DISTINCT FROM OLD.envelope
     OR NEW.payload IS DISTINCT FROM OLD.payload
     OR NEW.payload_hash IS DISTINCT FROM OLD.payload_hash
     OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at
     OR NEW.correlation_id IS DISTINCT FROM OLD.correlation_id
     OR NEW.causation_id IS DISTINCT FROM OLD.causation_id
     OR NEW.traceparent IS DISTINCT FROM OLD.traceparent THEN
    RAISE EXCEPTION 'outbox message envelope is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER invoices_outbox_immutable_envelope
  BEFORE UPDATE OR DELETE ON invoices.outbox_messages
  FOR EACH ROW EXECUTE FUNCTION invoices.guard_outbox_update();

CREATE TABLE invoices.inbox_messages (
  consumer_name varchar(64) NOT NULL CHECK (consumer_name <> ''),
  message_id text NOT NULL CHECK (message_id <> ''),
  message_type text NOT NULL CHECK (message_type <> ''),
  partition_key text NOT NULL CHECK (partition_key <> ''),
  schema_version text NOT NULL CHECK (schema_version <> ''),
  owner_version bigint NOT NULL CHECK (owner_version > 0),
  payload_hash char(64) NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  envelope_hash char(64) NOT NULL CHECK (envelope_hash ~ '^[0-9a-f]{64}$'),
  payload jsonb NOT NULL,
  envelope jsonb NOT NULL CHECK (jsonb_typeof(envelope) = 'object'),
  state varchar(16) NOT NULL DEFAULT 'Processing'
    CHECK (state IN ('Processing', 'Processed', 'Quarantined')),
  lease_owner varchar(128) NOT NULL,
  lease_until timestamptz NOT NULL,
  attempt integer NOT NULL DEFAULT 1 CHECK (attempt > 0),
  received_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  processed_at timestamptz,
  quarantined_at timestamptz,
  quarantine_reason text CHECK (quarantine_reason IS NULL OR length(quarantine_reason) BETWEEN 1 AND 512),
  outcome text CHECK (outcome IS NULL OR outcome <> ''),
  result jsonb,
  PRIMARY KEY (consumer_name, message_id),
  CHECK ((envelope ->> 'envelopeVersion' = schema_version
    AND envelope ->> 'messageId' = message_id AND envelope ->> 'messageType' = message_type
    AND envelope -> 'payload' = payload) IS TRUE),
  CHECK ((state = 'Processing' AND processed_at IS NULL AND quarantined_at IS NULL
      AND quarantine_reason IS NULL AND result IS NULL AND outcome IS NULL)
    OR (state = 'Processed' AND processed_at IS NOT NULL AND quarantined_at IS NULL
      AND quarantine_reason IS NULL AND result IS NOT NULL AND outcome IS NOT NULL AND lease_owner = '')
    OR (state = 'Quarantined' AND processed_at IS NULL AND quarantined_at IS NOT NULL
      AND quarantine_reason IS NOT NULL AND result IS NOT NULL AND outcome IS NOT NULL AND lease_owner = ''))
);
CREATE INDEX invoices_inbox_unprocessed_idx
  ON invoices.inbox_messages (consumer_name, received_at, message_id) WHERE state = 'Processing';
CREATE FUNCTION invoices.guard_inbox_update() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'durable Inbox cannot be deleted' USING ERRCODE = '23514';
  END IF;
  IF OLD.state <> 'Processing' OR NEW.attempt < OLD.attempt OR
     (NEW.consumer_name,NEW.message_id,NEW.message_type,NEW.partition_key,NEW.schema_version,
      NEW.owner_version,NEW.payload_hash,NEW.envelope_hash,NEW.payload,NEW.envelope,NEW.received_at)
      IS DISTINCT FROM
     (OLD.consumer_name,OLD.message_id,OLD.message_type,OLD.partition_key,OLD.schema_version,
      OLD.owner_version,OLD.payload_hash,OLD.envelope_hash,OLD.payload,OLD.envelope,OLD.received_at) THEN
    RAISE EXCEPTION 'Inbox envelope and terminal outcome are immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER invoices_inbox_guard BEFORE UPDATE OR DELETE ON invoices.inbox_messages
  FOR EACH ROW EXECUTE FUNCTION invoices.guard_inbox_update();

CREATE TABLE invoices.inbox_quarantine (
  consumer_name varchar(64) NOT NULL CHECK (consumer_name <> ''),
  topic text NOT NULL CHECK (topic <> ''),
  "partition" integer NOT NULL CHECK ("partition" >= 0),
  "offset" bigint NOT NULL CHECK ("offset" >= 0),
  message_id text,
  message_type text,
  partition_key text,
  schema_version text,
  payload_hash char(64) CHECK (payload_hash IS NULL OR payload_hash ~ '^[0-9a-f]{64}$'),
  envelope_hash char(64) CHECK (envelope_hash IS NULL OR envelope_hash ~ '^[0-9a-f]{64}$'),
  envelope jsonb,
  reason text NOT NULL CHECK (length(reason) BETWEEN 1 AND 512),
  quarantined_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  PRIMARY KEY (consumer_name, topic, "partition", "offset")
);
CREATE FUNCTION invoices.reject_inbox_quarantine_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Inbox quarantine is append-only' USING ERRCODE = '23514';
END;
$$;
CREATE TRIGGER invoices_inbox_quarantine_guard BEFORE UPDATE OR DELETE ON invoices.inbox_quarantine
  FOR EACH ROW EXECUTE FUNCTION invoices.reject_inbox_quarantine_mutation();

REVOKE ALL ON SCHEMA invoices FROM PUBLIC;
REVOKE ALL ON ALL TABLES IN SCHEMA invoices FROM PUBLIC;
GRANT USAGE ON SCHEMA invoices TO coffee_invoices_api_rw;
GRANT SELECT, INSERT, UPDATE ON TABLE invoices.invoices TO coffee_invoices_api_rw;
GRANT SELECT, INSERT, UPDATE ON TABLE invoices.invoice_headers TO coffee_invoices_api_rw;
GRANT SELECT, INSERT ON TABLE invoices.invoice_header_observations TO coffee_invoices_api_rw;
GRANT SELECT, INSERT, UPDATE ON TABLE invoices.allocations TO coffee_invoices_api_rw;
GRANT SELECT, INSERT ON TABLE invoices.revisions TO coffee_invoices_api_rw;
GRANT SELECT, INSERT, UPDATE ON TABLE invoices.review TO coffee_invoices_api_rw;
GRANT SELECT, INSERT, UPDATE ON TABLE invoices.inbox_messages TO coffee_invoices_api_rw;
GRANT SELECT, INSERT ON TABLE invoices.inbox_quarantine TO coffee_invoices_api_rw;
GRANT SELECT, INSERT, UPDATE ON TABLE invoices.outbox_messages TO coffee_invoices_api_rw;
REVOKE ALL ON FUNCTION invoices.guard_inbox_update(),
  invoices.reject_inbox_quarantine_mutation(),
  invoices.guard_outbox_update() FROM PUBLIC;
