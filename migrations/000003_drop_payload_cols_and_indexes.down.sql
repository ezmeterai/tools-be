-- Rollback: raw_payload, first_seen_at, and last_synced_at were originally NOT NULL in 000001,
-- but are re-added as NULL here so rollback succeeds safely on non-empty tables whose rows
-- no longer retain historical payload/sync-audit values (and LONGTEXT cannot have a literal default).
ALTER TABLE pg_flip_payments
  ADD COLUMN bill_link VARCHAR(255) NULL,
  ADD COLUMN bill_title VARCHAR(512) NULL,
  ADD COLUMN sender_name VARCHAR(255) NULL,
  ADD COLUMN sender_bank_type VARCHAR(64) NULL,
  ADD COLUMN virtual_account_number VARCHAR(100) NULL,
  ADD COLUMN payment_url TEXT NULL,
  ADD COLUMN raw_payload LONGTEXT NULL,
  ADD COLUMN first_seen_at DATETIME NULL,
  ADD COLUMN last_synced_at DATETIME NULL,
  ADD COLUMN late_alerted_at DATETIME NULL;

CREATE INDEX idx_pg_flip_created_at ON pg_flip_payments (created_at);
CREATE INDEX idx_pg_flip_completed_at ON pg_flip_payments (completed_at);
CREATE INDEX idx_pg_flip_status_settlement ON pg_flip_payments (status, settlement_date);
CREATE INDEX idx_pg_flip_disbursement ON pg_flip_payments (disbursement_id);
CREATE INDEX idx_sync_runs_job_started ON sync_runs (job_type, started_at);
