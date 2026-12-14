// The only inputs to these fixed statements are the verified company, date bounds, and row limit.
const scopedOrders = `
  SELECT org_id, order_id, customer_id, ordered_on
  FROM sales.orders
  WHERE org_id = $1 AND ordered_on >= $2::date AND ordered_on < $3::date
`;

const orderTotals = `
  SELECT o.org_id, o.order_id, o.customer_id, o.ordered_on, sum(i.quantity * i.unit_price) AS revenue
  FROM scoped_orders AS o
  JOIN sales.order_items AS i USING (org_id, order_id)
  GROUP BY o.org_id, o.order_id, o.customer_id, o.ordered_on
`;

const productTotals = `
  SELECT p.product_id, p.name AS product, sum(i.quantity * i.unit_price) AS revenue, sum(i.quantity) AS units
  FROM scoped_orders AS o
  JOIN sales.order_items AS i USING (org_id, order_id)
  JOIN sales.products AS p USING (org_id, product_id)
  GROUP BY p.product_id, p.name
`;

export const salesKpiTotals = `
  WITH totals AS (
    SELECT count(DISTINCT o.order_id) AS orders,
           coalesce(sum(i.quantity), 0) AS units,
           coalesce(sum(i.quantity * i.unit_price), 0) AS revenue
    FROM sales.orders AS o LEFT JOIN sales.order_items AS i USING (org_id, order_id)
    WHERE o.org_id = $1 AND o.ordered_on >= $2 AND o.ordered_on < $3
  )
  SELECT orders::text, units::text, revenue::numeric(38, 2)::text,
         coalesce(round(revenue / nullif(orders, 0), 2), 0)::numeric(38, 2)::text AS average_order_value
  FROM totals`;

export const businessQueries = {
  monthly_revenue: `
    WITH scoped_orders AS (${scopedOrders}), order_totals AS (${orderTotals})
    SELECT to_char(date_trunc('month', ordered_on::timestamp), 'YYYY-MM') AS month,
           sum(revenue)::text AS revenue
    FROM order_totals GROUP BY 1 ORDER BY 1 LIMIT $4
  `,
  top_products: `
    WITH scoped_orders AS (${scopedOrders}), product_totals AS (${productTotals})
    SELECT product, revenue::text AS revenue, units::text AS units
    FROM product_totals ORDER BY product_totals.revenue DESC, product_id LIMIT $4
  `,
  top_customers: `
    WITH scoped_orders AS (${scopedOrders}), order_totals AS (${orderTotals}),
    totals AS (
      SELECT c.customer_id, c.name AS customer, sum(o.revenue) AS revenue
      FROM order_totals AS o JOIN sales.customers AS c USING (org_id, customer_id)
      GROUP BY c.customer_id, c.name
    )
    SELECT customer, revenue::text AS revenue FROM totals ORDER BY totals.revenue DESC, customer_id LIMIT $4
  `,
  revenue_by_category: `
    WITH scoped_orders AS (${scopedOrders}), totals AS (
      SELECT c.category_id, c.name AS category, sum(i.quantity * i.unit_price) AS revenue
      FROM scoped_orders AS o
      JOIN sales.order_items AS i USING (org_id, order_id)
      JOIN sales.products AS p USING (org_id, product_id)
      JOIN sales.categories AS c USING (org_id, category_id)
      GROUP BY c.category_id, c.name
    )
    SELECT category, revenue::text AS revenue FROM totals ORDER BY totals.revenue DESC, category_id LIMIT $4
  `,
  revenue_by_city: `
    WITH scoped_orders AS (${scopedOrders}), order_totals AS (${orderTotals}), totals AS (
      SELECT c.city, sum(o.revenue) AS revenue
      FROM order_totals AS o JOIN sales.customers AS c USING (org_id, customer_id) GROUP BY c.city
    )
    SELECT city, revenue::text AS revenue FROM totals ORDER BY totals.revenue DESC, city LIMIT $4
  `,
  order_count: `
    WITH scoped_orders AS (${scopedOrders})
    SELECT count(*)::text AS orders FROM scoped_orders LIMIT $4
  `,
  average_order_value: `
    WITH scoped_orders AS (${scopedOrders}), order_totals AS (${orderTotals})
    SELECT round(avg(revenue), 2)::text AS average_order_value FROM order_totals HAVING count(*) > 0 LIMIT $4
  `,
  units_sold_by_product: `
    WITH scoped_orders AS (${scopedOrders}), product_totals AS (${productTotals})
    SELECT product, units::text AS units FROM product_totals ORDER BY product_totals.units DESC, product_id LIMIT $4
  `,
  repeat_customers: `
    WITH scoped_orders AS (${scopedOrders}), totals AS (
      SELECT c.customer_id, c.name AS customer, count(*) AS orders
      FROM scoped_orders AS o JOIN sales.customers AS c USING (org_id, customer_id)
      GROUP BY c.customer_id, c.name HAVING count(*) > 1
    )
    SELECT customer, orders::text AS orders FROM totals ORDER BY totals.orders DESC, customer_id LIMIT $4
  `,
  largest_orders: `
    WITH scoped_orders AS (${scopedOrders}), order_totals AS (${orderTotals})
    SELECT order_id, ordered_on::text AS ordered_on, revenue::text AS revenue
    FROM order_totals ORDER BY order_totals.revenue DESC, order_id LIMIT $4
  `,
} as const;

export const compareCityRevenue = `
  WITH scoped_orders AS (
    SELECT o.* FROM (${scopedOrders}) AS o
    WHERE EXISTS (
      SELECT 1 FROM staging.flat_sales AS f WHERE f.org_id = o.org_id AND f.order_id = o.order_id
    )
  ), order_totals AS (${orderTotals}),
  flat_lines AS (
    SELECT customer_id, customer_city AS city, quantity, unit_price
    FROM staging.expanded_flat_sales
    WHERE org_id = $1 AND ordered_on >= $2::date AND ordered_on < $3::date
  ),
  flat AS (
    SELECT city, sum(quantity * unit_price) AS revenue FROM flat_lines GROUP BY city
  ),
  normalized AS (
    SELECT c.city, sum(o.revenue) AS revenue
    FROM order_totals AS o JOIN sales.customers AS c USING (org_id, customer_id) GROUP BY c.city
  ),
  conflicting AS (
    SELECT customer_id, array_agg(DISTINCT city ORDER BY city) AS recorded_cities
    FROM flat_lines GROUP BY customer_id HAVING count(DISTINCT city) > 1
  ),
  merged AS (
    SELECT coalesce(f.city, n.city) AS city,
           coalesce(f.revenue, 0)::text AS flat_revenue,
           coalesce(n.revenue, 0)::text AS normalized_revenue
    FROM flat AS f FULL JOIN normalized AS n USING (city)
  )
  SELECT
    coalesce((SELECT sum(revenue)::text FROM flat), '0') AS flat_total,
    coalesce((SELECT sum(revenue)::text FROM normalized), '0') AS normalized_total,
    (SELECT count(*)::text FROM merged) AS city_count,
    (SELECT count(*)::text FROM conflicting) AS conflict_count,
    coalesce((
      SELECT json_agg(sample ORDER BY sample.city)
      FROM (SELECT * FROM merged ORDER BY city LIMIT $4) AS sample
    ), '[]'::json) AS cities,
    coalesce((
      SELECT json_agg(sample ORDER BY sample.customer_id)
      FROM (
        SELECT c.name AS customer, c.customer_id, f.recorded_cities, c.city AS canonical_city
        FROM conflicting AS f
        JOIN sales.customers AS c ON c.org_id = $1 AND c.customer_id = f.customer_id
        ORDER BY c.customer_id LIMIT $4
      ) AS sample
    ), '[]'::json) AS conflicts
`;

export const listOrders = `
  SELECT o.order_id, o.ordered_on::text AS ordered_on, o.customer_id, c.name AS customer
  FROM sales.orders AS o JOIN sales.customers AS c USING (org_id, customer_id)
  WHERE o.org_id = $1
    AND ($2::date IS NULL OR o.ordered_on >= $2)
    AND ($3::date IS NULL OR o.ordered_on < $3)
    AND ($4::text IS NULL OR o.customer_id = $4)
    AND ($5::text IS NULL OR EXISTS (
      SELECT 1 FROM sales.order_items AS i
      WHERE i.org_id = o.org_id AND i.order_id = o.order_id AND i.product_id = $5
    ))
    AND ($6::date IS NULL OR (o.ordered_on, o.order_id) < ($6, $7::text))
  ORDER BY o.ordered_on DESC, o.order_id DESC LIMIT $8
`;

export const findCustomer = `SELECT customer_id FROM sales.customers WHERE org_id = $1 AND customer_id = $2`;
export const findProducts = `SELECT product_id, catalog_price::text FROM sales.products WHERE org_id = $1 AND product_id = ANY($2::text[])`;
export const insertOrder = `
  INSERT INTO sales.orders (org_id, order_id, customer_id, ordered_on) VALUES ($1, $2, $3, $4)
`;
export const insertOrderItems = `
  INSERT INTO sales.order_items (org_id, order_id, line_no, product_id, quantity, unit_price)
  SELECT $1, $2, line_no::int, product_id, quantity, unit_price
  FROM unnest($3::text[], $4::int[], $5::numeric[]) WITH ORDINALITY AS line(product_id, quantity, unit_price, line_no)
`;
