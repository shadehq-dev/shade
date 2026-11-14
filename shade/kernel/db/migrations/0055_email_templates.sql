-- The wording of core's emails an admin edited (decision 0010 point 30): one row per email and language, only the
-- edited ones.
CREATE TABLE "email_templates" (
	"template" text NOT NULL,
	"language" text NOT NULL,
	"subject" text NOT NULL,
	"body" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "email_templates_template_language_pk" PRIMARY KEY("template","language")
);
