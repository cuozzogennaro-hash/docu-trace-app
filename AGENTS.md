
- Activity profile source of truth is company_settings.activity_profile; localStorage haccp.activityProfile is only a cache (shared store in src/hooks/useActivityProfile.tsx). Why: choice must be per company, not per device.
- Temperature/sanitation entry window logic lives in src/lib/backfillWindow.ts (UI) and must mirror the database trigger/RPC checks; SQL awaiting owner approval is kept in drizzle/pending/ (never in drizzle/migrations, where it would be auto-applied). Why: preview and production share one database.
