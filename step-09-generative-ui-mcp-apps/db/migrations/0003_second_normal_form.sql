CREATE TABLE staging.orders_2nf (
  org_id text NOT NULL,
  order_id text NOT NULL,
  ordered_on date NOT NULL,
  customer_id text NOT NULL,
  customer_name text NOT NULL,
  customer_email text NOT NULL,
  customer_city text NOT NULL,
  PRIMARY KEY (org_id, order_id)
);

CREATE TABLE staging.order_items_2nf (
  org_id text NOT NULL,
  order_id text NOT NULL,
  line_no integer NOT NULL CHECK (line_no > 0),
  product_id text NOT NULL,
  product_name text NOT NULL,
  category_id text NOT NULL,
  category_name text NOT NULL,
  catalog_price numeric(12, 2) NOT NULL CHECK (catalog_price >= 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(12, 2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id) REFERENCES staging.orders_2nf (org_id, order_id)
);

-- The demo city conflict is across orders. The target key rejects inconsistent headers within an order.
INSERT INTO staging.orders_2nf
SELECT DISTINCT org_id, order_id, ordered_on, customer_id, customer_name, customer_email, customer_city
FROM staging.sales_1nf;

INSERT INTO staging.order_items_2nf
SELECT org_id, order_id, line_no, product_id, product_name, category_id, category_name,
       catalog_price, quantity, unit_price
FROM staging.sales_1nf;
