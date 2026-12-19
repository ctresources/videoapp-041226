-- Community & Support (2026-12-19, the owner's approved mockup
-- docs/mockups/community-tab.html): questions, wins and support posts every
-- account can read, with consent before a first post or reply, and an AI check
-- before anything is shown.
--
-- Server only: row level security is on with no policies, so a browser session
-- can read or write none of it. Everything goes through app/api/community,
-- which checks consent, blocks and who may see a held post.

-- One row per person who has agreed (or been blocked). consent_text keeps the
-- exact words they agreed to.
create table if not exists public.community_members (
  user_id uuid primary key references auth.users(id) on delete cascade,
  consented_at timestamptz,
  consent_version text,
  consent_text text,
  left_at timestamptz,
  blocked_at timestamptz,
  reply_emails boolean not null default true,
  email_token uuid not null default gen_random_uuid() unique,
  created_at timestamptz not null default now()
);

create table if not exists public.community_posts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  -- Posted by the owner as the SparkReels Team.
  as_team boolean not null default false,
  kind text not null check (kind in ('question', 'win', 'support')),
  body text not null check (char_length(body) between 1 and 4000),
  -- Paths in the private community bucket.
  photos text[] not null default '{}',
  -- A YouTube video: only its id and public details, never a file.
  video_id text,
  video_title text,
  video_channel text,
  video_channel_url text,
  -- live: everyone. held: the filter wasn't sure. hidden: reported.
  -- held and hidden show only to the writer and the owner.
  status text not null default 'held' check (status in ('live', 'held', 'hidden')),
  held_reason text,
  -- Set when the owner approves it: a later report emails, but no longer hides.
  reviewed_at timestamptz,
  answered_at timestamptz,
  pinned_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists community_posts_feed_idx on public.community_posts (status, created_at desc);
create index if not exists community_posts_user_idx on public.community_posts (user_id, created_at desc);

create table if not exists public.community_replies (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.community_posts(id) on delete cascade,
  -- Null only for Sparklee.
  user_id uuid references auth.users(id) on delete cascade,
  author text not null default 'member' check (author in ('member', 'team', 'sparklee')),
  body text not null check (char_length(body) between 1 and 4000),
  status text not null default 'held' check (status in ('live', 'held', 'hidden')),
  held_reason text,
  reviewed_at timestamptz,
  created_at timestamptz not null default now(),
  check (author = 'sparklee' or user_id is not null)
);
create index if not exists community_replies_post_idx on public.community_replies (post_id, created_at);
create index if not exists community_replies_user_idx on public.community_replies (user_id, created_at desc);
create index if not exists community_replies_status_idx on public.community_replies (status) where status <> 'live';

create table if not exists public.community_likes (
  post_id uuid not null references public.community_posts(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create index if not exists community_likes_user_idx on public.community_likes (user_id);

create table if not exists public.community_reports (
  id uuid primary key default gen_random_uuid(),
  post_id uuid references public.community_posts(id) on delete cascade,
  reply_id uuid references public.community_replies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  check (num_nonnulls(post_id, reply_id) = 1),
  unique (post_id, user_id),
  unique (reply_id, user_id)
);
create index if not exists community_reports_user_idx on public.community_reports (user_id);

alter table public.community_members enable row level security;
alter table public.community_posts enable row level security;
alter table public.community_replies enable row level security;
alter table public.community_likes enable row level security;
alter table public.community_reports enable row level security;

-- New tables need explicit grants since 2026-10-30; the server's role only.
revoke all on public.community_members, public.community_posts, public.community_replies,
  public.community_likes, public.community_reports from anon, authenticated;
grant all on public.community_members, public.community_posts, public.community_replies,
  public.community_likes, public.community_reports to service_role;

-- Photos: private, read through links the server signs for signed-in members.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('community', 'community', false, 5242880, array['image/jpeg'])
on conflict (id) do nothing;
