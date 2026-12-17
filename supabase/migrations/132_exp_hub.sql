-- Sparklee in the eXp Hub (2026-12-17, the owner's ask).
--
-- The Hub's API cannot read direct messages, so Sparklee does two things
-- there: it messages agents who linked their Hub account (a video is ready,
-- the week's ideas are drafted), and it answers anyone who messages it with
-- a link into SparkReels. Every table here is read and written by the server
-- only: row level security is on with no policies.

-- One row per SparkReels account that linked (or is linking) a Hub account.
-- Linked once linked_at is set: the agent tapped the link Sparklee sent to
-- their Hub inbox while signed in to this account, which proves both are theirs.
-- Not unique on hub_user_id: one agent's two linked SparkReels accounts may
-- both send to the same Hub inbox.
create table if not exists public.exp_hub_links (
  user_id uuid primary key references auth.users(id) on delete cascade,
  hub_user_id text not null,
  hub_email text not null,
  hub_name text,
  token_hash text,
  sent_at timestamptz,
  linked_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists exp_hub_links_hub_user on public.exp_hub_links (hub_user_id) where linked_at is not null;
alter table public.exp_hub_links enable row level security;

-- The webhook the Hub sends messages to, and the secret its deliveries are
-- signed with (shown once by the Hub, when the webhook is made). One row.
create table if not exists public.exp_hub_settings (
  id int primary key default 1 check (id = 1),
  webhook_id text,
  webhook_secret text,
  updated_at timestamptz not null default now()
);
alter table public.exp_hub_settings enable row level security;

-- When Sparklee last answered in a chat, so an agent typing five messages
-- gets one reply, not five. Key: the direct chat, or chat:person in a group.
create table if not exists public.exp_hub_replies (
  key text primary key,
  replied_at timestamptz not null
);
alter table public.exp_hub_replies enable row level security;
