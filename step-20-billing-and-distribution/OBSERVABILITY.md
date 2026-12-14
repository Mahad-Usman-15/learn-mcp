# Stockroom observability

In the Cloudflare dashboard, open the Worker’s **Observability** view. Filter logs for `stockroom.tool` and the tool name. The entry contains the verified company and user IDs, outcome, coarse error category, elapsed milliseconds, and trace ID. Use the trace ID to find the tool span and its database, queue-send, or Workflow-create child span. A queue consumer is a separate invocation; compare its time with the producer and use the job’s request ID from refusal or retry logs where available.

Use `npx cf observability tail` for a live call and `npx cf o11y telemetry query --help` for the account’s stored telemetry query options. Compare error counts and duration distributions before and after a release. For a queued report, check Workflow status and queue retry counts; for a database span, check Hyperdrive availability. For an HTTP 401 before MCP dispatch, inspect the Worker invocation and OAuth configuration rather than expecting a tool log.

Logs do not include token values, tool arguments, SQL parameters, confirmation state, or response bodies. Treat company and user identifiers as private; crop them out of screenshots.
