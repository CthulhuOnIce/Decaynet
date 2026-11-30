-- Visitor analytics: Matomo and / or Google Analytics (GA4), set in Admin → Site settings.
-- Both are off until configured. The IDs are public (they're in every page's HTML), so they live
-- in site_settings with the rest. What the app sends, and when, is in src/lib/components/Analytics.svelte.

alter table public.site_settings
  add column if not exists analytics_matomo_url text
    check (analytics_matomo_url is null or analytics_matomo_url ~ '^https://[^\s]+/$'),
  add column if not exists analytics_matomo_site_id text
    check (analytics_matomo_site_id is null or analytics_matomo_site_id ~ '^[0-9]{1,9}$'),
  -- Matomo without cookies (no consent banner needed in most places)
  add column if not exists analytics_matomo_cookieless boolean not null default true,
  add column if not exists analytics_ga_id text
    check (analytics_ga_id is null or analytics_ga_id ~ '^G-[A-Z0-9]{4,16}$'),
  -- people signed in (editors, admins) aren't counted
  add column if not exists analytics_skip_signed_in boolean not null default true,
  -- a browser's Do Not Track / Global Privacy Control turns it off
  add column if not exists analytics_respect_dnt boolean not null default true,
  -- nothing is loaded until a visitor says yes (a small banner)
  add column if not exists analytics_ask_consent boolean not null default false;
