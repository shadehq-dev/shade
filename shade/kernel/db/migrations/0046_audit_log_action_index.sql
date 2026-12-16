-- The action index (RS4e, 3 December 2026): the audit screen's action filter offers the actions recorded so far, read by a skip-scan over this index (a recursive CTE), instead of a full scan of the log on every opening of the screen.
CREATE INDEX "audit_log_action_idx" ON "audit_log" USING btree ("action");
