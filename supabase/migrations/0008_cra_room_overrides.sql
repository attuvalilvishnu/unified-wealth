ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS cra_room_overrides JSONB NOT NULL DEFAULT '{}'::jsonb;
