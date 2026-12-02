-- Holiday reels on AutoSparks (2026-12-02, the owner's approved mockup,
-- docs/mockups/autosparks-holiday-drafts.html): each holiday the agent ticks
-- is drafted about ten days ahead as a Celebrations reel. Nothing is made,
-- charged or posted until they press Make video and then Approve to post.

-- The agent's choices: on, holidays, time, accounts, outfit, shape. Null means
-- never changed, which starts on with five broad holidays (lib/holiday-reels.ts).
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS holiday_settings JSONB;

ALTER TABLE public.autopilot_drafts DROP CONSTRAINT IF EXISTS autopilot_drafts_source_check;
ALTER TABLE public.autopilot_drafts ADD CONSTRAINT autopilot_drafts_source_check
  CHECK (source = ANY (ARRAY['autosparks'::text, 'halo'::text, 'halo_promo'::text, 'email'::text, 'sparklee'::text, 'holiday'::text]));

-- One draft per holiday per year (topic = "<holiday id>:<year>"). Skipped ones
-- count too, so Skip drops that holiday for the year.
CREATE UNIQUE INDEX IF NOT EXISTS uniq_holiday_draft ON public.autopilot_drafts (user_id, topic)
  WHERE source = 'holiday';
