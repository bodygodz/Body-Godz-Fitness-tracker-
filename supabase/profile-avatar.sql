-- Profile photo column. Storage, folder policies, and the column grant
-- are in supabase/avatar-storage.sql. Run that file. This statement only
-- adds the column and is safe to run more than once.
-- This file has not been applied from the app.

alter table public.profiles add column if not exists avatar_url text not null default '';
