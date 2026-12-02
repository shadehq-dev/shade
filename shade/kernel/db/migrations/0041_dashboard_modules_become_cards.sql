-- The dashboard's modules are called cards: `dashboard_layouts.modules` is `cards` (2 December 2026).
ALTER TABLE "dashboard_layouts" RENAME COLUMN "modules" TO "cards";
