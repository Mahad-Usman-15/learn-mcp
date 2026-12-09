-- A view keeps the aligned cell split identical in the migration and in the later comparison.
CREATE VIEW staging.expanded_flat_sales WITH (security_invoker = true) AS
SELECT f.org_id, f.order_id, (f.line_start + item.position - 1)::integer AS line_no,
       f.ordered_on, f.customer_id, f.customer_name, f.customer_email, f.customer_city,
       item.product_id, item.product_name, item.category_id, item.category_name,
       item.catalog_price::numeric(12, 2) AS catalog_price,
       item.quantity::integer AS quantity, item.sale_price::numeric(12, 2) AS unit_price
FROM staging.flat_sales AS f
CROSS JOIN LATERAL unnest(
  string_to_array(f.product_ids, '|'), string_to_array(f.product_names, '|'),
  string_to_array(f.category_ids, '|'), string_to_array(f.category_names, '|'),
  string_to_array(f.catalog_prices, '|'), string_to_array(f.quantities, '|'),
  string_to_array(f.sale_prices, '|')
) WITH ORDINALITY AS item(product_id, product_name, category_id, category_name,
                          catalog_price, quantity, sale_price, position);

CREATE TABLE staging.sales_1nf (
  org_id text NOT NULL,
  order_id text NOT NULL,
  line_no integer NOT NULL CHECK (line_no > 0),
  ordered_on date NOT NULL,
  customer_id text NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  product_id text NOT NULL,
  product_name text NOT NULL,
  category_id text NOT NULL,
  category_name text NOT NULL,
  catalog_price numeric(12, 2) NOT NULL CHECK (catalog_price >= 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(12, 2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, order_id, line_no)
);

INSERT INTO staging.sales_1nf SELECT * FROM staging.expanded_flat_sales;
