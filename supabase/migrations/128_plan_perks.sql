-- Plan perks (2026-12-04, the owner's call). Extras given to one account on
-- top of its plan, without changing the plan or the bill:
--   'twin'             Digital Twin, which is otherwise Producer-only
--   'circle_unlimited' AI Avatar in Circle up to 1 a day, as on Producer
-- Only the server or an admin can set them (protect_profile_privileges below).
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS plan_perks text[] NOT NULL DEFAULT '{}';

CREATE OR REPLACE FUNCTION public.protect_profile_privileges()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
begin
  if current_user not in ('authenticated', 'anon') then
    return new;
  end if;
  if public.get_my_role() = 'admin' then
    return new;
  end if;

  if tg_op = 'UPDATE' and (
       new.role is distinct from old.role
    or new.suspended is distinct from old.suspended
    or new.subscription_tier is distinct from old.subscription_tier
    or new.subscription_status is distinct from old.subscription_status
    or new.credits_remaining is distinct from old.credits_remaining
    or new.long_credits_remaining is distinct from old.long_credits_remaining
    or new.purchased_short_videos is distinct from old.purchased_short_videos
    or new.purchased_long_videos is distinct from old.purchased_long_videos
    or new.stripe_customer_id is distinct from old.stripe_customer_id
    or new.stripe_subscription_id is distinct from old.stripe_subscription_id
    or new.current_period_end is distinct from old.current_period_end
    or new.cancel_at_period_end is distinct from old.cancel_at_period_end
    or new.first_video_generated_at is distinct from old.first_video_generated_at
    or new.look_gen_count is distinct from old.look_gen_count
    or new.look_gen_period is distinct from old.look_gen_period
    or new.staff_video_cap is distinct from old.staff_video_cap
    or new.plan_bundle is distinct from old.plan_bundle
    or new.twin_outfit_look_ids is distinct from old.twin_outfit_look_ids
    or new.staff_permissions is distinct from old.staff_permissions
    or new.plan_videos_override is distinct from old.plan_videos_override
    or new.plan_perks is distinct from old.plan_perks
  ) then
    raise exception 'Not allowed to change account privileges' using errcode = '42501';
  end if;

  if tg_op = 'INSERT' and (
       coalesce(new.role, 'user') <> 'user'
    or coalesce(new.suspended, false)
    or coalesce(new.subscription_tier, 'free') <> 'free'
    or coalesce(new.purchased_short_videos, 0) > 0
    or coalesce(new.purchased_long_videos, 0) > 0
    or new.stripe_customer_id is not null
    or new.stripe_subscription_id is not null
    or new.plan_bundle is not null
    or coalesce(array_length(new.twin_outfit_look_ids, 1), 0) > 0
    or new.staff_permissions is not null
    or new.plan_videos_override is not null
    or coalesce(array_length(new.plan_perks, 1), 0) > 0
  ) then
    raise exception 'Not allowed to set account privileges' using errcode = '42501';
  end if;

  return new;
end;
$$;

-- Abby, who is helping build the app: keeps her Digital Twin on Creator and
-- gets unlimited AI Avatar in Circle.
UPDATE public.profiles
   SET plan_perks = ARRAY['twin', 'circle_unlimited']
 WHERE id = '41acf274-0e72-46f6-81f8-de648bfced06';
