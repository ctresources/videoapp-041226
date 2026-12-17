-- The look of the on-screen cards and charts (2026-12-17, the owner's ask):
-- "dark" (near-black with the brand colour, the default) or "light" (the
-- cream cards videos had before). Null means dark.
alter table public.profiles add column if not exists card_style text
  check (card_style is null or card_style in ('dark', 'light'));
