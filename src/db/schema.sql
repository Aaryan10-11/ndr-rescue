-- Every TMS write is saved here before it is sent, so a crash or a lost
-- response can always be retried with the same idempotency key.
CREATE TABLE IF NOT EXISTS tms_writes (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id       TEXT NOT NULL,
  ndr_id          TEXT NOT NULL,
  awb             TEXT NOT NULL,
  action          TEXT NOT NULL,
  payload         JSONB NOT NULL,
  idempotency_key TEXT NOT NULL UNIQUE,
  status          TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'succeeded', 'rejected')),
  response        JSONB,
  error           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- One final outcome per NDR: a re-attempt or an RTO, never two bookings.
-- The TMS does not enforce this, so the database does.
CREATE UNIQUE INDEX IF NOT EXISTS one_final_outcome_per_ndr
  ON tms_writes (tenant_id, ndr_id)
  WHERE action IN ('reattempt', 'rto') AND status <> 'rejected';

CREATE INDEX IF NOT EXISTS pending_writes ON tms_writes (created_at) WHERE status = 'pending';
