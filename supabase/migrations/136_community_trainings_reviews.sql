-- Trainings and Reviews in Community & Support (2026-12-19, the owner's
-- approved mockup docs/mockups/community-tab.html). Server only, like the rest
-- of the Community: no browser access, everything goes through app/api/community.

-- A live training: one date, or a series that repeats at the same local time.
create table if not exists public.community_trainings (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(title) between 1 and 140),
  starts_at timestamptz not null,
  minutes int not null default 60 check (minutes between 5 and 480),
  repeats text not null default 'once' check (repeats in ('once', 'weekly', 'monthly')),
  time_zone text not null default 'America/New_York',
  join_url text not null,
  passcode text,
  created_at timestamptz not null default now()
);

-- A recording is a link (Zoom, Google Drive, YouTube), never a file.
-- url is null when the owner said a past training has no recording.
create table if not exists public.community_recordings (
  id uuid primary key default gen_random_uuid(),
  training_id uuid references public.community_trainings(id) on delete set null,
  title text not null check (char_length(title) between 1 and 140),
  held_at timestamptz not null,
  url text,
  passcode text,
  created_at timestamptz not null default now(),
  unique (training_id, held_at)
);
create index if not exists community_recordings_held_idx on public.community_recordings (held_at desc);

-- One review per account. may_show is the member's own yes, with the words
-- they agreed to; shown_at is the owner picking it for the website. The
-- website can only ever have a review with both.
create table if not exists public.community_reviews (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references auth.users(id) on delete cascade,
  stars int not null check (stars between 1 and 5),
  body text not null check (char_length(body) between 1 and 1000),
  may_show boolean not null default false,
  consent_text text,
  consented_at timestamptz,
  shown_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (may_show or shown_at is null),
  check (not may_show or (consent_text is not null and consented_at is not null))
);

alter table public.community_trainings enable row level security;
alter table public.community_recordings enable row level security;
alter table public.community_reviews enable row level security;

revoke all on public.community_trainings, public.community_recordings, public.community_reviews from anon, authenticated;
grant all on public.community_trainings, public.community_recordings, public.community_reviews to service_role;
