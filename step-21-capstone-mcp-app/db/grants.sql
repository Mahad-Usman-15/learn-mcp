GRANT USAGE ON SCHEMA inventory TO inventory_connector;
GRANT SELECT ON ALL TABLES IN SCHEMA inventory TO inventory_connector;
GRANT INSERT ON inventory.purchase_orders, inventory.purchase_order_lines, inventory.stock_movements TO inventory_connector;
GRANT UPDATE (status, approved_by, received_by) ON inventory.purchase_orders TO inventory_connector;
