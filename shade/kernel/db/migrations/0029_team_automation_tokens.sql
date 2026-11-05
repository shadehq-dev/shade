-- Automation tokens (decision 0006 point 12, roadmap item 9): the token kind `automation`, for an admin's trusted
-- scripts on the admin API. Its actions are kept in `api_tokens.actions`, as a service token's are.
ALTER TYPE "public"."api_token_kind" ADD VALUE 'automation';
