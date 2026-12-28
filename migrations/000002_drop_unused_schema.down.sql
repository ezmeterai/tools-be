-- 5. Antrian backfill historis (port dari 0003 + 0004)
CREATE TABLE IF NOT EXISTS backfill_queue (
  id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  start_date DATE NOT NULL,
  end_date DATE NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'pending',
  last_page INT NOT NULL DEFAULT 0,
  total_page INT NOT NULL DEFAULT 0,
  pages_fetched INT NOT NULL DEFAULT 0,
  records_upserted INT NOT NULL DEFAULT 0,
  retry_count INT NOT NULL DEFAULT 0,
  error_message TEXT NULL,
  started_at DATETIME NULL,
  finished_at DATETIME NULL,
  updated_at DATETIME NOT NULL,
  PRIMARY KEY (id),
  INDEX idx_backfill_status (status, id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE pg_flip_payments
  ADD COLUMN settlement_type VARCHAR(64) NULL,
  ADD COLUMN qris_issuer VARCHAR(128) NULL;
