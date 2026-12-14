CREATE UNIQUE INDEX invitation_pending_company_email
  ON invitation (organizationId, email) WHERE status = 'pending';
