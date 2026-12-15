
- Activity profile source of truth is company_settings.activity_profile; localStorage haccp.activityProfile is only a cache (shared store in src/hooks/useActivityProfile.tsx). Why: choice must be per company, not per device.
