CREATE SCHEMA staging;

-- Raw spreadsheet cells are retained so the comparison tool can show what was imported.
CREATE TABLE staging.flat_sales (
  org_id text NOT NULL,
  order_id text NOT NULL,
  line_start integer NOT NULL CHECK (line_start > 0),
  ordered_on date NOT NULL,
  customer_id text NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_ids text NOT NULL,
  product_names text NOT NULL,
  category_ids text NOT NULL,
  category_names text NOT NULL,
  catalog_prices text NOT NULL,
  quantities text NOT NULL,
  sale_prices text NOT NULL,
  PRIMARY KEY (org_id, order_id, line_start),
  CHECK (
    cardinality(string_to_array(product_ids, '|')) > 0
    AND cardinality(string_to_array(product_ids, '|')) = ALL (ARRAY[
      cardinality(string_to_array(product_names, '|')),
      cardinality(string_to_array(category_ids, '|')),
      cardinality(string_to_array(category_names, '|')),
      cardinality(string_to_array(catalog_prices, '|')),
      cardinality(string_to_array(quantities, '|')),
      cardinality(string_to_array(sale_prices, '|'))
    ])
  )
);

WITH months AS (
  SELECT month, make_date(2026, month, 1) AS first_day
  FROM generate_series(1, 12) AS m(month)
)
INSERT INTO staging.flat_sales
SELECT 'stockroom-demo', to_char(first_day, 'YYYYMM') || '-' || order_suffix,
       line_start, first_day + day_offset,
       customer_id, customer_name, customer_email, customer_city,
       product_ids, product_names, category_ids, category_names, catalog_prices, quantities, sale_prices
FROM months
CROSS JOIN LATERAL (
  VALUES
  ('01', 0, 1, 'alder', 'Alder Market', 'alder@example.org',
   CASE WHEN month = 1 THEN 'Seattle' ELSE 'Portland' END,
   CASE WHEN month <= 3 THEN 'wrap|tape' ELSE 'wrap' END,
   CASE WHEN month <= 3 THEN 'Kraft Wrap|Packing Tape' ELSE 'Kraft Wrap' END,
   CASE WHEN month <= 3 THEN 'shipping|shipping' ELSE 'shipping' END,
   CASE WHEN month <= 3 THEN 'Shipping Supplies|Shipping Supplies' ELSE 'Shipping Supplies' END,
   CASE WHEN month <= 3 THEN '12|25' ELSE '12' END,
   CASE WHEN month <= 3 THEN '2|1' ELSE '2' END,
   CASE WHEN month <= 3 THEN '10|25' ELSE '10' END),
  ('01', 0, 2, 'alder', 'Alder Market', 'alder@example.org', 'Portland',
   'tape', 'Packing Tape', 'shipping', 'Shipping Supplies', '25', '1', '25'),
  ('02', 9, 1, 'beacon', 'Beacon Home', 'beacon@example.org', 'Tacoma',
   'wrap', 'Kraft Wrap', 'shipping', 'Shipping Supplies', '12', '3', '12'),
  ('03', 19, 1, 'alder', 'Alder Market', 'alder@example.org', 'Portland',
   'bin', 'Parts Bin', 'storage', 'Storage', '5', '4', '5')
) AS fixture(order_suffix, day_offset, line_start, customer_id, customer_name, customer_email,
             customer_city, product_ids, product_names, category_ids, category_names, catalog_prices,
             quantities, sale_prices)
WHERE line_start <> 2 OR month > 3;
