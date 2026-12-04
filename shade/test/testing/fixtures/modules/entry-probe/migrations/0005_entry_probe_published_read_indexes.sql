CREATE UNIQUE INDEX "entry_probe_cards_published_version_unique" ON "entry_probe_cards" USING btree ("published_version_id") WHERE "entry_probe_cards"."published_version_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_menu_published_version_unique" ON "entry_probe_menu" USING btree ("published_version_id") WHERE "entry_probe_menu"."published_version_id" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_pages_published_version_unique" ON "entry_probe_pages" USING btree ("published_version_id") WHERE "entry_probe_pages"."published_version_id" is not null;--> statement-breakpoint
CREATE INDEX "entry_probe_pages_versions_title_idx" ON "entry_probe_pages_versions" USING btree ("title");--> statement-breakpoint
CREATE INDEX "entry_probe_pages_versions_slug_idx" ON "entry_probe_pages_versions" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "entry_probe_pages_versions_locales_locale_title_idx" ON "entry_probe_pages_versions_locales" USING btree ("locale","title");--> statement-breakpoint
CREATE INDEX "entry_probe_pages_versions_locales_locale_slug_idx" ON "entry_probe_pages_versions_locales" USING btree ("locale","slug");--> statement-breakpoint
CREATE UNIQUE INDEX "entry_probe_posts_published_version_unique" ON "entry_probe_posts" USING btree ("published_version_id") WHERE "entry_probe_posts"."published_version_id" is not null;--> statement-breakpoint
CREATE INDEX "entry_probe_posts_versions_title_idx" ON "entry_probe_posts_versions" USING btree ("title");--> statement-breakpoint
CREATE INDEX "entry_probe_posts_versions_slug_idx" ON "entry_probe_posts_versions" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "entry_probe_posts_versions_date_idx" ON "entry_probe_posts_versions" USING btree ("date");--> statement-breakpoint
CREATE INDEX "entry_probe_posts_versions_locales_locale_title_idx" ON "entry_probe_posts_versions_locales" USING btree ("locale","title");--> statement-breakpoint
CREATE INDEX "entry_probe_posts_versions_locales_locale_slug_idx" ON "entry_probe_posts_versions_locales" USING btree ("locale","slug");