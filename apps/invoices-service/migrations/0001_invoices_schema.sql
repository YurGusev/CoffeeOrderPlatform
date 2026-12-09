-- W2 Invoices: собственный owner-схема и логические сущности p2.
-- Миграция DDL-only: runtime-роль не получает прав на изменения схемы.
CREATE SCHEMA invoices;

CREATE TABLE invoices.invoice_headers (
  header_ref text PRIMARY KEY CHECK (header_ref ~ '^hdr_[0-9A-HJKMNP-TV-Z]{26}$'),
  provider_account_scope varchar(128) NOT NULL CHECK (provider_account_scope <> ''),
  supplier_invoice_ref text CHECK (supplier_invoice_ref IS NULL OR supplier_invoice_ref <> ''),
  identity_state varchar(8) NOT NULL DEFAULT 'Unstable'
    CHECK (identity_state IN ('Stable', 'Unstable')),
  semantic_hash char(64) NOT NULL CHECK (semantic_hash ~ '^[0-9a-f]{64}$'),
  state varchar(10) NOT NULL DEFAULT 'Observed'
    CHECK (state IN ('Observed', 'Linked', 'InWork', 'Review', 'Superseded')),
  invoice_ref text,
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  CHECK (state <> 'Superseded' OR invoice_ref IS NULL),
  CHECK (identity_state <> 'Stable' OR supplier_invoice_ref IS NOT NULL),
  CHECK (updated_at >= created_at)
);

CREATE TABLE invoices.invoice_header_observations (
  observation_ref text PRIMARY KEY CHECK (observation_ref <> ''),
  header_ref text NOT NULL REFERENCES invoices.invoice_headers(header_ref) ON DELETE RESTRICT,
  semantic_hash char(64) NOT NULL CHECK (semantic_hash ~ '^[0-9a-f]{64}$'),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  payload_hash char(64) NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  observed_at timestamptz NOT NULL,
  received_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  UNIQUE (header_ref, semantic_hash),
  CHECK (received_at >= observed_at)
);

CREATE TABLE invoices.invoices (
  invoice_ref text PRIMARY KEY CHECK (invoice_ref ~ '^inv_[0-9A-HJKMNP-TV-Z]{26}$'),
  header_ref text NOT NULL UNIQUE
    REFERENCES invoices.invoice_headers(header_ref) ON DELETE RESTRICT,
  state varchar(10) NOT NULL DEFAULT 'Draft'
    CHECK (state IN ('Draft', 'InWork', 'Allocated', 'Ready', 'Review', 'Void')),
  currency char(3) NOT NULL DEFAULT 'RUB' CHECK (currency = 'RUB'),
  total_minor bigint CHECK (total_minor IS NULL OR total_minor >= 0),
  allocated_minor bigint NOT NULL DEFAULT 0 CHECK (allocated_minor >= 0),
  version bigint NOT NULL DEFAULT 1 CHECK (version > 0),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  CHECK (total_minor IS NULL OR allocated_minor <= total_minor),
  CHECK (updated_at >= created_at)
);

CREATE TABLE invoices.allocations (
  allocation_ref text PRIMARY KEY CHECK (allocation_ref ~ '^alc_[0-9A-HJKMNP-TV-Z]{26}$'),
  invoice_ref text NOT NULL REFERENCES invoices.invoices(invoice_ref) ON DELETE RESTRICT,
  order_ref text NOT NULL CHECK (order_ref <> ''),
  order_item_ref text NOT NULL CHECK (order_item_ref <> ''),
  quantity_milli bigint NOT NULL CHECK (quantity_milli > 0),
  supplier_unit_price_minor bigint CHECK (supplier_unit_price_minor IS NULL OR supplier_unit_price_minor >= 0),
  allocated_minor bigint CHECK (allocated_minor IS NULL OR allocated_minor >= 0),
  currency char(3) NOT NULL DEFAULT 'RUB' CHECK (currency = 'RUB'),
  allocation_status varchar(8) NOT NULL DEFAULT 'Pending'
    CHECK (allocation_status IN ('Pending', 'Review', 'Applied')),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  updated_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  UNIQUE (invoice_ref, order_ref, order_item_ref),
  UNIQUE (invoice_ref, allocation_ref),
  CHECK (allocation_status <> 'Applied' OR allocated_minor IS NOT NULL),
  CHECK (allocation_status = 'Applied' OR allocated_minor IS NULL),
  CHECK (updated_at >= created_at)
);

CREATE TABLE invoices.revisions (
  revision_ref text PRIMARY KEY CHECK (revision_ref <> ''),
  invoice_ref text NOT NULL REFERENCES invoices.invoices(invoice_ref) ON DELETE RESTRICT,
  revision_no integer NOT NULL CHECK (revision_no > 0),
  semantic_hash char(64) NOT NULL CHECK (semantic_hash ~ '^[0-9a-f]{64}$'),
  state varchar(10) NOT NULL DEFAULT 'Draft'
    CHECK (state IN ('Draft', 'Published', 'Superseded')),
  payload jsonb NOT NULL CHECK (jsonb_typeof(payload) = 'object'),
  payload_hash char(64) NOT NULL CHECK (payload_hash ~ '^[0-9a-f]{64}$'),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  UNIQUE (invoice_ref, revision_no),
  UNIQUE (invoice_ref, semantic_hash)
);

CREATE TABLE invoices.review (
  review_ref text PRIMARY KEY CHECK (review_ref <> ''),
  invoice_ref text REFERENCES invoices.invoices(invoice_ref) ON DELETE RESTRICT,
  header_ref text REFERENCES invoices.invoice_headers(header_ref) ON DELETE RESTRICT,
  allocation_ref text REFERENCES invoices.allocations(allocation_ref) ON DELETE RESTRICT,
  reason_code varchar(64) NOT NULL CHECK (reason_code <> ''),
  state varchar(8) NOT NULL DEFAULT 'Open'
    CHECK (state IN ('Open', 'Resolved', 'Dismissed')),
  detail jsonb NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(detail) = 'object'),
  created_at timestamptz NOT NULL DEFAULT transaction_timestamp(),
  resolved_at timestamptz,
  resolution text,
  CHECK (num_nonnulls(invoice_ref, header_ref, allocation_ref) >= 1),
  CHECK (state <> 'Open' OR (resolved_at IS NULL AND resolution IS NULL)),
  CHECK (state = 'Open' OR (resolved_at IS NOT NULL AND resolution IS NOT NULL))
);
