-- A planned notification is claimed as `sending` and settled once its channel answered, so a send cut off midway is
-- given again instead of shown as sent (codebase review phase 2, F1).
ALTER TYPE "public"."notification_status" ADD VALUE 'sending' BEFORE 'sent';