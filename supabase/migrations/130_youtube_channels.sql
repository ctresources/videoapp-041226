-- A second YouTube channel on one account (2026-12-12, the owner's approved
-- mockup mockups/two-youtube-channels.html; admin accounts only).
--
-- The default channel stays on profiles.youtube_* exactly as before, so
-- everything that posts to "YouTube" keeps working. Any other channel lives
-- here. Tokens are encrypted like the profile's (lib/crypto/tokens.ts).
-- Server only: no policies, so a browser session can read nothing.
create table if not exists public.youtube_channels (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  channel_id text not null,
  channel_name text,
  channel_thumbnail text,
  access_token text,
  refresh_token text,
  token_expires_at timestamptz,
  created_at timestamptz not null default now(),
  unique (user_id, channel_id)
);

alter table public.youtube_channels enable row level security;

-- New tables need explicit grants since 2026-10-30.
grant all on public.youtube_channels to service_role;

-- Which channel a YouTube post went to, so a later thumbnail change or a
-- cancel uses that channel's connection. Null on older posts: the default.
alter table public.social_posts add column if not exists youtube_channel_id text;
