-- Birthdays and home anniversaries from BoldTrail (2026-12-02, the owner's
-- approved mockup, docs/mockups/boldtrail-reminders.html). A card on
-- AutoSparks about a week ahead; Approve to send emails that client through
-- the agent's BoldTrail on the day. Nothing is made, charged or sent without
-- a press.

-- The agent's choices (on, who, video, time, text), plus the shared videos
-- and when BoldTrail was last read. Server-written only (lib/reminders).
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS reminder_settings JSONB;

-- What was read from BoldTrail per contact, and closing dates typed in here.
CREATE TABLE IF NOT EXISTS public.client_reminder_contacts (
  user_id             UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  contact_id          TEXT NOT NULL,
  name                TEXT,
  email               TEXT,
  status              INT,
  birthday            DATE,
  spouse_name         TEXT,
  spouse_birthday     DATE,
  -- From the agent's BoldTrail transactions.
  closing_date        DATE,
  -- Typed in on AutoSparks (Add closing dates).
  manual_closing_date DATE,
  -- When the contact's own record was read (birthdays), for refreshing.
  checked_at          TIMESTAMPTZ,
  seen_at             TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, contact_id)
);
ALTER TABLE public.client_reminder_contacts ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Own reminder contacts: read" ON public.client_reminder_contacts FOR SELECT USING (auth.uid() = user_id);
GRANT SELECT ON public.client_reminder_contacts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_reminder_contacts TO service_role;

-- One card per person, occasion and day.
CREATE TABLE IF NOT EXISTS public.client_reminders (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  contact_id  TEXT NOT NULL,
  kind        TEXT NOT NULL CHECK (kind IN ('birthday', 'spouse_birthday', 'home')),
  -- Who it greets (the spouse, for a spouse's birthday) and the contact's email.
  name        TEXT NOT NULL,
  email       TEXT,
  years       INT,
  event_date  DATE NOT NULL,
  slot_at     TIMESTAMPTZ NOT NULL,
  mode        TEXT NOT NULL DEFAULT 'same' CHECK (mode IN ('same', 'personal', 'email')),
  subject     TEXT NOT NULL,
  note        TEXT NOT NULL,
  also_text   BOOLEAN NOT NULL DEFAULT FALSE,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'approved', 'sent', 'skipped', 'failed')),
  -- A personal video's project; video_id is set when one is chosen (a recording).
  project_id  UUID REFERENCES public.projects(id) ON DELETE SET NULL,
  video_id    UUID,
  sent_at     TIMESTAMPTZ,
  error       TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, contact_id, kind, event_date)
);
CREATE INDEX IF NOT EXISTS idx_client_reminders_due ON public.client_reminders (status, slot_at);
ALTER TABLE public.client_reminders ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Own reminders: read" ON public.client_reminders FOR SELECT USING (auth.uid() = user_id);
GRANT SELECT ON public.client_reminders TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.client_reminders TO service_role;
