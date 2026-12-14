CREATE ROLE stockroom_sales_connector LOGIN NOBYPASSRLS;

DO $$
DECLARE
  business_table regclass;
  table_owner name;
BEGIN
  FOREACH business_table IN ARRAY ARRAY[
    'sales.customers', 'sales.categories', 'sales.products', 'sales.orders', 'sales.order_items',
    'staging.flat_sales', 'staging.sales_1nf', 'staging.orders_2nf', 'staging.order_items_2nf'
  ]::regclass[]
  LOOP
    SELECT pg_get_userbyid(relowner) INTO STRICT table_owner FROM pg_class WHERE oid = business_table;
    EXECUTE format('ALTER TABLE %s ENABLE ROW LEVEL SECURITY', business_table);
    EXECUTE format('ALTER TABLE %s FORCE ROW LEVEL SECURITY', business_table);
    EXECUTE format(
      'CREATE POLICY tenant_rows ON %s FOR ALL
       USING (org_id = nullif(current_setting(''app.tenant_id'', true), ''''))
       WITH CHECK (org_id = nullif(current_setting(''app.tenant_id'', true), ''''))',
      business_table
    );
    EXECUTE format('REVOKE ALL ON TABLE %s FROM PUBLIC', business_table);
    EXECUTE format('REVOKE TRUNCATE ON TABLE %s FROM %I', business_table, table_owner);
    IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_sales_reader') THEN
      EXECUTE format('REVOKE ALL ON TABLE %s FROM stockroom_sales_reader', business_table);
    END IF;
  END LOOP;

  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'stockroom_sales_reader') THEN
    REVOKE ALL ON staging.expanded_flat_sales FROM stockroom_sales_reader;
    REVOKE USAGE ON SCHEMA sales, staging FROM stockroom_sales_reader;
  END IF;
END;
$$;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA sales, staging, sales_admin FROM PUBLIC;
REVOKE ALL ON staging.expanded_flat_sales FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA sales, staging, sales_admin FROM PUBLIC;

GRANT USAGE ON SCHEMA sales, staging TO stockroom_sales_connector;
GRANT SELECT ON sales.customers, sales.categories, sales.products, sales.orders,
  sales.order_items, staging.flat_sales, staging.expanded_flat_sales TO stockroom_sales_connector;
GRANT INSERT ON sales.orders, sales.order_items TO stockroom_sales_connector;
