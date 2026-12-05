-- Profile photos in Storage, with the public URL on profiles.avatar_url.
-- This file has not been applied to the live project.
-- Run the whole file once in the Supabase SQL editor for the Curly Girl
-- project (igqxmqirscpurssbuacu). Safe to run more than once.
-- Do not apply it from the app, and do not create accounts to test it.
--
-- What it does:
-- 1. profiles.avatar_url holds the public URL (empty when there is no photo).
--    A signed-in person may update that column on their own row. The existing
--    "cgf profiles update" policy still requires the row id to be auth.uid().
-- 2. The public "avatars" bucket stores one file per person at
--    <user id>/avatar.jpg or <user id>/avatar.webp.
-- 3. Anyone can read a profile photo (public bucket URL).
--    Insert, update, and delete are limited to that person's own folder,
--    and only to the avatar file name. Upsert needs all three write policies
--    plus the read policy.
-- Linked trainers and clients already read each other's profile rows through
-- "cgf profiles read", so avatar_url follows that same link. This file does
-- not change who can read a profile.

alter table public.profiles add column if not exists avatar_url text not null default '';

grant update (avatar_url) on table public.profiles to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'avatars',
  'avatars',
  true,
  2097152,
  array['image/jpeg', 'image/webp', 'image/png']::text[]
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "cgf avatar read" on storage.objects;
create policy "cgf avatar read"
  on storage.objects
  for select
  to anon, authenticated
  using (bucket_id = 'avatars');

drop policy if exists "cgf avatar insert" on storage.objects;
create policy "cgf avatar insert"
  on storage.objects
  for insert
  to authenticated
  with check (
    bucket_id = 'avatars'
    and coalesce(array_length(storage.foldername(name), 1), 0) = 1
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and storage.filename(name) in ('avatar.jpg', 'avatar.webp')
  );

drop policy if exists "cgf avatar update" on storage.objects;
create policy "cgf avatar update"
  on storage.objects
  for update
  to authenticated
  using (
    bucket_id = 'avatars'
    and coalesce(array_length(storage.foldername(name), 1), 0) = 1
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and storage.filename(name) in ('avatar.jpg', 'avatar.webp')
  )
  with check (
    bucket_id = 'avatars'
    and coalesce(array_length(storage.foldername(name), 1), 0) = 1
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and storage.filename(name) in ('avatar.jpg', 'avatar.webp')
  );

drop policy if exists "cgf avatar delete" on storage.objects;
create policy "cgf avatar delete"
  on storage.objects
  for delete
  to authenticated
  using (
    bucket_id = 'avatars'
    and coalesce(array_length(storage.foldername(name), 1), 0) = 1
    and (storage.foldername(name))[1] = (select auth.uid())::text
    and storage.filename(name) in ('avatar.jpg', 'avatar.webp')
  );

notify pgrst, 'reload schema';
