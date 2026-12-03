-- Welcome video (2026-12-03, the owner's approved mockup): it pops up once in
-- Spark Studio for accounts made from today on. Stamped when it is shown.
alter table public.profiles add column if not exists welcome_video_seen_at timestamptz;
