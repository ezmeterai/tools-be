DROP TABLE IF EXISTS backfill_queue;

ALTER TABLE pg_flip_payments
  DROP COLUMN settlement_type,
  DROP COLUMN qris_issuer;
