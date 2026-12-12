CREATE TABLE tool_confirmations (
  nonce TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL
);
CREATE INDEX tool_confirmations_expiry ON tool_confirmations (expires_at);
