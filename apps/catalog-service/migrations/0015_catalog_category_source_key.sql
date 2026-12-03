ALTER TABLE catalog.snapshot_products
  ADD COLUMN category_source_key text CHECK (
    category_source_key IS NULL OR (
      char_length(category_source_key) BETWEEN 1 AND 200
      AND category_source_key ~ '^[a-z0-9]+([/-][a-z0-9]+)*$'
    )
  );

ALTER TABLE catalog.products
  ADD COLUMN category_source_key text CHECK (
    category_source_key IS NULL OR (
      char_length(category_source_key) BETWEEN 1 AND 200
      AND category_source_key ~ '^[a-z0-9]+([/-][a-z0-9]+)*$'
    )
  );

DROP VIEW catalog.active_products;

CREATE VIEW catalog.active_products AS
  SELECT product.snapshot_ref, product.product_ref, product.display_name, product.display_name_sort_key,
         product.created_at, product.category_name, product.category_code, product.category_source_key
    FROM catalog.catalog_state AS state
    JOIN catalog.products AS product ON product.snapshot_ref = state.active_snapshot_ref
   WHERE state.id = true;

GRANT SELECT ON TABLE catalog.active_products TO coffee_catalog_api_ro;
