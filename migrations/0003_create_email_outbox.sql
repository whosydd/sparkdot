-- Local and test mailbox written by the test email adapter.
-- Production deployments do not expose any HTTP endpoint that reads this table.
CREATE TABLE IF NOT EXISTS "email_outbox" (
  "id" TEXT NOT NULL PRIMARY KEY,
  "to" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "html" TEXT,
  "createdAt" DATE NOT NULL
);
