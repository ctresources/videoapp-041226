-- "Introduce yourself" posts in the Community (2026-12-19).
alter table public.community_posts drop constraint if exists community_posts_kind_check;
alter table public.community_posts add constraint community_posts_kind_check
  check (kind in ('intro', 'question', 'win', 'support'));
