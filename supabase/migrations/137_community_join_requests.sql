-- Ask to join the Community (2026-12-19, the owner's ask: "similar to facebook
-- groups, where you ask to join and then be approved by admin"; mockup
-- docs/mockups/community-join.html). Paid accounts ask, the owner approves.
--
-- In: approved_at set and declined_at empty. Waiting: requested_at only.
-- declined_at is set when the owner declines or removes someone, and only the
-- owner's later approval clears it. rules_text keeps the rules they agreed to.
alter table public.community_members
  add column if not exists requested_at timestamptz,
  add column if not exists join_note text check (char_length(join_note) <= 500),
  add column if not exists rules_version text,
  add column if not exists rules_text text,
  add column if not exists approved_at timestamptz,
  add column if not exists declined_at timestamptz;
