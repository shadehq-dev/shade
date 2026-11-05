-- A radio field in Forms (roadmap step 9: the website editor, what SHADE's own site needed): a form field's type may be
-- `radio`, a choice shown as radio buttons in a fieldset, with the same choices as a `select`.
ALTER TABLE "forms_fields" DROP CONSTRAINT "forms_fields_type_check";--> statement-breakpoint
ALTER TABLE "forms_fields" ADD CONSTRAINT "forms_fields_type_check" CHECK ("forms_fields"."type" in ('text', 'textarea', 'email', 'phone', 'number', 'date', 'select', 'radio', 'checkbox'));
