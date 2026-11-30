-- My images → Delete (2026-11-30). Hides an image from the list; the row stays
-- so it still counts against the monthly AI image allowance (counted from
-- these rows), and the file stays so an article header or post using it keeps
-- working.
alter table public.generated_images add column if not exists hidden_at timestamptz;
