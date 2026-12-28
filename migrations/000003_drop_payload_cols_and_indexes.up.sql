ALTER TABLE pg_flip_payments
  DROP COLUMN raw_payload,
  DROP COLUMN bill_link,
  DROP COLUMN bill_title,
  DROP COLUMN sender_name,
  DROP COLUMN sender_bank_type,
  DROP COLUMN virtual_account_number,
  DROP COLUMN payment_url,
  DROP COLUMN first_seen_at,
  DROP COLUMN last_synced_at,
  DROP COLUMN late_alerted_at,
  DROP INDEX idx_pg_flip_created_at,
  DROP INDEX idx_pg_flip_completed_at,
  DROP INDEX idx_pg_flip_disbursement,
  DROP INDEX idx_pg_flip_status_settlement;

ALTER TABLE sync_runs
  DROP INDEX idx_sync_runs_job_started;
