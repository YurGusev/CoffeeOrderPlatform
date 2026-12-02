ALTER TABLE catalog.snapshot_products
  ADD COLUMN category_code text CHECK (
    category_code IS NULL OR (
      char_length(category_code) BETWEEN 1 AND 100
      AND category_code ~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    )
  );
