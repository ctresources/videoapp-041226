-- Email delivery status (2026-11-28, the owner's approved mockup:
-- docs/mockups/email-delivery-status.html). One row per email SparkReels
-- sends to someone for an agent (Email it, review asks, Halo leads), keyed by
-- the mail service's id. Its webhook (/api/webhooks/resend) moves the status
-- on: sent → delivered, bounced, complained or delayed. BoldTrail sends are
-- not here: BoldTrail reports nothing back.

create table if not exists public.email_deliveries (
  email_id text primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  to_email text not null,
  status text not null default 'sent' check (status in ('sent', 'delivered', 'bounced', 'complained', 'delayed')),
  reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists email_deliveries_user_idx on public.email_deliveries (user_id, created_at desc);

-- Read and written by the server only (service role), like video_email_sends.
alter table public.email_deliveries enable row level security;

-- New tables need explicit grants since 2026-10-30.
grant select, insert, update, delete on public.email_deliveries to service_role;
