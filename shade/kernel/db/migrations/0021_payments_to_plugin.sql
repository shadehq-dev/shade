-- Payments leave core for the official payments plugin (batch E2, 18 November 2026; decision 0049 point 9.7): the
-- plugin keeps its own table (payments_payments, in its migrations). Not in production, so no rows move.
DROP TABLE "payments" CASCADE;