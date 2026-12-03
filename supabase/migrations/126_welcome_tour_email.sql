-- Send welcome tour (2026-12-03, the owner's approved mockup): an email with the
-- welcome video, sent by hand from the Admin panel to free accounts, once each.
alter table public.profiles add column if not exists welcome_tour_sent_at timestamptz;
