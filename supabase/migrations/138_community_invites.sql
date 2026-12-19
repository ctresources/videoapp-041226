-- Inviting paid customers to the Community (2026-12-19, the owner's ask).
-- invited_at: the one invitation email went out. card_closed_at: they closed
-- the card on Home. A row with only these is not a request to join.
alter table public.community_members
  add column if not exists invited_at timestamptz,
  add column if not exists card_closed_at timestamptz;
