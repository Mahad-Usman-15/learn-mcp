ALTER TABLE sales.reports DROP CONSTRAINT reports_status_check;
ALTER TABLE sales.reports ADD CONSTRAINT reports_status_check CHECK (status IN (
  'queued', 'awaiting_confirmation', 'reading_sales', 'awaiting_approval', 'published', 'refused', 'failed', 'cancelled'
));
ALTER TABLE sales.reports ADD COLUMN is_task boolean NOT NULL DEFAULT false;
ALTER TABLE sales.reports ADD COLUMN confirmation_response boolean;
GRANT UPDATE (confirmation_response) ON sales.reports TO stockroom_sales_connector;
