-- Christmas Magic: migrate existing mobile-number login to email OTP.
-- Run this once in Supabase SQL Editor AFTER deploying the updated server.
-- Existing gifts, payments and trials keep their existing app_users UUIDs.

alter table public.app_users
  alter column mobile drop not null;

alter table public.app_users
  drop constraint if exists app_users_mobile_check;

alter table public.app_users
  add column if not exists email text;

create unique index if not exists app_users_email_unique
  on public.app_users (email)
  where email is not null;
