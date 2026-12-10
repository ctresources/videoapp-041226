-- Plan perks (2026-12-10, the owner's call): two more extras for one account.
--   'scenes_unlimited'  no daily cap on AI scenes behind the camera
--   'images_unlimited'  no monthly cap on AI images
-- Abby, who is helping build the app, gets both on top of her existing perks.
UPDATE public.profiles
   SET plan_perks = (
     SELECT array_agg(DISTINCT p)
       FROM unnest(plan_perks || ARRAY['scenes_unlimited', 'images_unlimited']) AS p
   )
 WHERE id = '41acf274-0e72-46f6-81f8-de648bfced06';
