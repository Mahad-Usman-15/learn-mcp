CREATE SCHEMA sales;

CREATE TABLE sales.customers (
  org_id text NOT NULL,
  customer_id text NOT NULL,
  name text NOT NULL,
  email text NOT NULL,
  city text NOT NULL,
  PRIMARY KEY (org_id, customer_id),
  UNIQUE (org_id, email)
);

CREATE TABLE sales.categories (
  org_id text NOT NULL,
  category_id text NOT NULL,
  name text NOT NULL,
  PRIMARY KEY (org_id, category_id),
  UNIQUE (org_id, name)
);

CREATE TABLE sales.products (
  org_id text NOT NULL,
  product_id text NOT NULL,
  category_id text NOT NULL,
  name text NOT NULL,
  catalog_price numeric(12, 2) NOT NULL CHECK (catalog_price >= 0),
  PRIMARY KEY (org_id, product_id),
  FOREIGN KEY (org_id, category_id) REFERENCES sales.categories (org_id, category_id)
);

CREATE TABLE sales.orders (
  org_id text NOT NULL,
  order_id text NOT NULL,
  customer_id text NOT NULL,
  ordered_on date NOT NULL,
  PRIMARY KEY (org_id, order_id),
  FOREIGN KEY (org_id, customer_id) REFERENCES sales.customers (org_id, customer_id)
);

CREATE TABLE sales.order_items (
  org_id text NOT NULL,
  order_id text NOT NULL,
  line_no integer NOT NULL CHECK (line_no > 0),
  product_id text NOT NULL,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price numeric(12, 2) NOT NULL CHECK (unit_price >= 0),
  PRIMARY KEY (org_id, order_id, line_no),
  FOREIGN KEY (org_id, order_id) REFERENCES sales.orders (org_id, order_id),
  FOREIGN KEY (org_id, product_id) REFERENCES sales.products (org_id, product_id)
);

CREATE INDEX orders_by_company_date ON sales.orders (org_id, ordered_on, order_id);
CREATE INDEX orders_by_company_customer ON sales.orders (org_id, customer_id);
CREATE INDEX order_items_by_company_product ON sales.order_items (org_id, product_id);
CREATE INDEX products_by_company_category ON sales.products (org_id, category_id);
CREATE INDEX flat_sales_by_company_date ON staging.flat_sales (org_id, ordered_on);

-- For this fixture, the most recent order is the authoritative customer snapshot.
INSERT INTO sales.customers
SELECT DISTINCT ON (org_id, customer_id) org_id, customer_id, customer_name, customer_email, customer_city
FROM staging.orders_2nf
ORDER BY org_id, customer_id, ordered_on DESC, order_id DESC;

INSERT INTO sales.categories
SELECT DISTINCT org_id, category_id, category_name FROM staging.order_items_2nf;

INSERT INTO sales.products
SELECT DISTINCT ON (i.org_id, i.product_id) i.org_id, i.product_id, i.category_id, i.product_name, i.catalog_price
FROM staging.order_items_2nf AS i
JOIN staging.orders_2nf AS o USING (org_id, order_id)
ORDER BY i.org_id, i.product_id, o.ordered_on DESC, i.order_id DESC, i.line_no DESC;

INSERT INTO sales.orders
SELECT org_id, order_id, customer_id, ordered_on FROM staging.orders_2nf;

INSERT INTO sales.order_items
SELECT org_id, order_id, line_no, product_id, quantity, unit_price FROM staging.order_items_2nf;
