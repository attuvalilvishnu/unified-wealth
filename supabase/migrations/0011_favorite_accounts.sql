
-- Add favorite accounts preferences to profiles table
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS favorite_accounts jsonb not null default '[]'::jsonb;