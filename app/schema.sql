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

CREATE TABLE IF NOT EXISTS ndrs (
  tenant_id     TEXT NOT NULL,
  ndr_id        TEXT NOT NULL,
  awb           TEXT NOT NULL,
  brand         TEXT NOT NULL,
  reason_code   TEXT NOT NULL,
  phone         TEXT NOT NULL,
  city          TEXT NOT NULL,
  attempted_at  TIMESTAMPTZ NOT NULL,
  event         JSONB NOT NULL,
  first_seen_at TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, ndr_id)
);

-- Already handled in the TMS, so we do not write to the customer. Added later, so databases from before are upgraded.
ALTER TABLE ndrs ADD COLUMN IF NOT EXISTS skipped BOOLEAN NOT NULL DEFAULT FALSE;

-- One conversation per failed delivery.
CREATE TABLE IF NOT EXISTS conversations (
  id               TEXT PRIMARY KEY,
  tenant_id        TEXT NOT NULL,
  ndr_id           TEXT NOT NULL,
  awb              TEXT NOT NULL,
  opt_out_scope    TEXT NOT NULL,
  language         TEXT NOT NULL,
  state            JSONB NOT NULL,
  handled_by       TEXT NOT NULL DEFAULT 'agent' CHECK (handled_by IN ('agent', 'human')),
  needs_human      TEXT,
  outcome          TEXT CHECK (outcome IN ('reattempt', 'rto', 'opted_out')),
  ai_cost_inr      DOUBLE PRECISION NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL,
  last_message_at  TIMESTAMPTZ NOT NULL,
  last_message_by  TEXT NOT NULL DEFAULT 'agent',
  reminded_at      TIMESTAMPTZ,
  resolved_at      TIMESTAMPTZ,
  UNIQUE (tenant_id, ndr_id)
);
CREATE INDEX IF NOT EXISTS ndrs_recent ON ndrs (tenant_id, attempted_at DESC);
CREATE INDEX IF NOT EXISTS conversations_recent ON conversations (tenant_id, last_message_at DESC);

CREATE TABLE IF NOT EXISTS messages (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations (id),
  author          TEXT NOT NULL CHECK (author IN ('customer', 'agent', 'human')),
  text            TEXT NOT NULL,
  external_id     TEXT,
  at              TIMESTAMPTZ NOT NULL,
  UNIQUE (conversation_id, external_id)
);

-- Everything that happened to a shipment, in order. Never holds message text or addresses.
CREATE TABLE IF NOT EXISTS events (
  id        BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  ndr_id    TEXT NOT NULL,
  type      TEXT NOT NULL,
  detail    TEXT NOT NULL DEFAULT '',
  at        TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS events_by_ndr ON events (tenant_id, ndr_id, id);

-- Who on the desk did it. Empty when it was the agent, the customer or the TMS. Added later, like the next two.
ALTER TABLE events ADD COLUMN IF NOT EXISTS by_name TEXT NOT NULL DEFAULT '';
ALTER TABLE messages ADD COLUMN IF NOT EXISTS by_name TEXT NOT NULL DEFAULT '';
-- Why the desk lead must look at this chat. Empty when it is not escalated.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS escalated TEXT;
-- When the desk deleted this chat from the queue. The row stays: without it the next poll would write to the customer again.
ALTER TABLE conversations ADD COLUMN IF NOT EXISTS removed_at TIMESTAMPTZ;

-- What the desk writes for itself. Customers and the AI never see it.
CREATE TABLE IF NOT EXISTS notes (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations (id),
  by_name         TEXT NOT NULL,
  text            TEXT NOT NULL,
  at              TIMESTAMPTZ NOT NULL
);
CREATE INDEX IF NOT EXISTS notes_by_conversation ON notes (conversation_id, id);

-- Checked before every message we send.
CREATE TABLE IF NOT EXISTS opt_outs (
  tenant_id TEXT NOT NULL,
  scope     TEXT NOT NULL,
  at        TIMESTAMPTZ NOT NULL,
  PRIMARY KEY (tenant_id, scope)
);

-- TMS keys sent by the test hooks, encrypted, so a test survives a restart.
CREATE TABLE IF NOT EXISTS tenant_keys (
  tenant_id  TEXT PRIMARY KEY,
  sealed_key TEXT NOT NULL
);

-- One copy of the app at a time per conversation. See lock() in database.py.
CREATE TABLE IF NOT EXISTS locks (
  name       TEXT PRIMARY KEY,
  holder     TEXT NOT NULL,
  expires_at TIMESTAMPTZ NOT NULL
);
