-- Идентичность заголовка стабильна только при полной паре ключей:
-- частичный unique не мешает нескольким Unstable-наблюдениям одного scope.
CREATE UNIQUE INDEX invoice_headers_stable_identity_idx
  ON invoices.invoice_headers (provider_account_scope, supplier_invoice_ref)
  WHERE supplier_invoice_ref IS NOT NULL AND identity_state = 'Stable';

CREATE INDEX invoice_headers_state_idx
  ON invoices.invoice_headers (state, updated_at DESC);
CREATE INDEX invoice_header_observations_timeline_idx
  ON invoices.invoice_header_observations (header_ref, observed_at DESC);
CREATE INDEX invoices_state_idx
  ON invoices.invoices (state, updated_at DESC);
CREATE INDEX allocations_invoice_idx
  ON invoices.allocations (invoice_ref, created_at);
CREATE INDEX allocations_order_idx
  ON invoices.allocations (order_ref, order_item_ref);
CREATE INDEX allocations_status_idx
  ON invoices.allocations (invoice_ref, allocation_status);
CREATE INDEX review_queue_idx
  ON invoices.review (state, created_at);
CREATE INDEX review_invoice_idx
  ON invoices.review (invoice_ref);
CREATE INDEX revisions_latest_idx
  ON invoices.revisions (invoice_ref, revision_no DESC);
