INSERT INTO inventory.settings VALUES
  (current_setting('app.tenant_id'), 'USD',
    CASE current_setting('app.tenant_id') WHEN 'demo-distributor' THEN 'Monday' ELSE 'Thursday' END, 4)
  ON CONFLICT DO NOTHING;
INSERT INTO inventory.products VALUES
  (current_setting('app.tenant_id'), 'WRAP', 'Kraft wrap', 8),
  (current_setting('app.tenant_id'), 'TAPE', 'Packing tape', 6),
  (current_setting('app.tenant_id'), 'BIN', 'Parts bin', 4)
  ON CONFLICT DO NOTHING;
INSERT INTO inventory.suppliers VALUES
  (current_setting('app.tenant_id'), 'primary',
    CASE current_setting('app.tenant_id') WHEN 'demo-distributor' THEN 'Demo Supply Co.' ELSE 'Retail Packing Co.' END,
    'Orders reviewed internally before sending.')
  ON CONFLICT DO NOTHING;
INSERT INTO inventory.supplier_products VALUES
  (current_setting('app.tenant_id'), 'primary', 'WRAP', 375),
  (current_setting('app.tenant_id'), 'primary', 'TAPE', 210),
  (current_setting('app.tenant_id'), 'primary', 'BIN', 650)
  ON CONFLICT DO NOTHING;
INSERT INTO inventory.stock_movements (org_id,movement_id,sku,quantity) VALUES
  (current_setting('app.tenant_id'), 'opening-wrap', 'WRAP',
    CASE current_setting('app.tenant_id') WHEN 'demo-distributor' THEN 3 ELSE 17 END),
  (current_setting('app.tenant_id'), 'opening-tape', 'TAPE', 13),
  (current_setting('app.tenant_id'), 'opening-bin', 'BIN', 2)
  ON CONFLICT DO NOTHING;
