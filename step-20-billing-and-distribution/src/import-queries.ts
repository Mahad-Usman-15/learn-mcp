export const saveImport = `
  INSERT INTO step20_operations.imports (org_id, import_id, user_id, request_id, csv_hash, row_count)
  VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT (org_id, import_id) DO NOTHING
`;

export const findImport = `
  SELECT request_id, csv_hash, row_count, refusal_reason, created_at FROM step20_operations.imports
  WHERE org_id = $1 AND import_id = $2 AND user_id = $3
`;

export const importCounts = `
  SELECT count(*) FILTER (WHERE failure_reason IS NULL)::int AS rows_done,
         count(*) FILTER (WHERE failure_reason IS NOT NULL)::int AS rows_failed
  FROM step20_operations.import_rows WHERE org_id = $1 AND import_id = $2
`;

// The caller holds the import lock. The order, its line and the outcome are
// committed together; already recorded row numbers are never passed here.
export const applyImportRows = `
  WITH incoming AS (
    SELECT * FROM jsonb_to_recordset($3::jsonb) AS input(
      row_number int, customer_id text, ordered_on date, product_id text, quantity int, failure_reason text
    )
  ), checked AS MATERIALIZED (
    SELECT incoming.*, 'import-step20-' || $2::uuid::text || '-' || row_number AS order_id,
      products.catalog_price,
      coalesce(failure_reason,
        CASE WHEN customers.customer_id IS NULL THEN 'Customer ID not found.'
             WHEN products.product_id IS NULL THEN 'Product ID not found.' END) AS reason
    FROM incoming LEFT JOIN sales.customers ON customers.org_id = $1 AND customers.customer_id = incoming.customer_id
    LEFT JOIN sales.products ON products.org_id = $1 AND products.product_id = incoming.product_id
  ), orders_written AS (
    INSERT INTO sales.orders (org_id, order_id, customer_id, ordered_on)
    SELECT $1, order_id, customer_id, ordered_on FROM checked WHERE reason IS NULL
    RETURNING order_id
  ), lines_written AS (
    INSERT INTO sales.order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
    SELECT $1, order_id, 1, product_id, quantity, catalog_price FROM checked JOIN orders_written USING (order_id)
  )
  INSERT INTO step20_operations.import_rows (org_id, import_id, row_number, failure_reason)
  SELECT $1, $2, row_number, reason FROM checked
`;
