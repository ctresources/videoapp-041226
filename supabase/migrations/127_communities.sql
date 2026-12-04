-- Community you serve (2026-12-04, the owner's approved mockup).
-- Settings → 1 · Content Preferences: the communities an agent markets to
-- (e.g. Kenyan, Mexican). The first is the default for a new video; Create
-- can pick another or none. Every writer reads it through
-- lib/api/writer-rules.ts, inside fair housing rules.
alter table public.profiles
  add column if not exists communities text[] not null default '{}';

comment on column public.profiles.communities is
  'Communities the agent serves (max 5, first = default for a video). Read by lib/api/writer-rules.ts.';
