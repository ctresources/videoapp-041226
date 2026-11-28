-- Opens and clicks (2026-11-28, the owner's approved mockup:
-- docs/mockups/email-open-click.html). The webhook saves when an email was
-- first opened and clicked; a click on the video is "Watched", a click on the
-- Google review button is "Clicked review". The two links are saved at send
-- time so a click can be told apart.

alter table public.email_deliveries
  add column if not exists watch_url text,
  add column if not exists review_url text,
  add column if not exists opened_at timestamptz,
  add column if not exists clicked_at timestamptz,
  add column if not exists watched_at timestamptz,
  add column if not exists review_clicked_at timestamptz;
