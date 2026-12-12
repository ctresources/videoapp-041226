-- Two Facebook Pages on one account (2026-12-12, the owner's approved mockup
-- mockups/two-facebook-pages.html; admin accounts only).
--
-- The Pages ticked in Settings, default first: [{ "id": "...", "name": "..." }].
-- Used only with two or more; the posting service's saved Page is then
-- cleared and each post names its Page. Null or one: the saved Page, as before.
alter table public.profiles add column if not exists facebook_pages jsonb;
