-- Run in Supabase SQL Editor. Keep RLS enabled; this app accesses data only
-- through the server-side service-role key. Never expose that key in the browser.
create extension if not exists pgcrypto;

create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  mobile text unique not null check (mobile ~ '^[6-9][0-9]{9}$'),
  created_at timestamptz not null default now()
);

create table if not exists public.trials (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  plan text not null check (plan in ('basic','magic','premium')),
  used_at timestamptz not null default now(),
  unique(user_id, plan)
);

create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  plan text not null check (plan in ('basic','magic','premium')),
  amount_paise integer not null,
  razorpay_order_id text unique not null,
  razorpay_payment_id text unique,
  status text not null default 'created' check (status in ('created','paid','redeemed','failed')),
  created_at timestamptz not null default now(),
  paid_at timestamptz
);

create table if not exists public.gifts (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.app_users(id) on delete cascade,
  plan text not null check (plan in ('basic','magic','premium')),
  slug text unique not null,
  recipient_name text not null,
  sender_name text not null,
  relationship text not null,
  message text not null,
  theme text not null default 'classic',
  music_url text,
  photo_urls jsonb not null default '[]'::jsonb,
  voice_url text,
  video_url text,
  closing_message text,
  gift_items jsonb not null default '[]'::jsonb,
  memory_game jsonb not null default '[]'::jsonb,
  password_hash text,
  scheduled_at timestamptz,
  quiz jsonb not null default '[]'::jsonb,
  staged_reveal jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.gift_reactions (
  id uuid primary key default gen_random_uuid(),
  gift_id uuid not null references public.gifts(id) on delete cascade,
  reaction text not null,
  sender_name text,
  created_at timestamptz not null default now()
);

create table if not exists public.gift_replies (
  id uuid primary key default gen_random_uuid(),
  gift_id uuid not null references public.gifts(id) on delete cascade,
  sender_name text,
  reply text not null,
  created_at timestamptz not null default now()
);

alter table public.app_users enable row level security;
alter table public.trials enable row level security;
alter table public.payments enable row level security;
alter table public.gifts enable row level security;
alter table public.gift_reactions enable row level security;
alter table public.gift_replies enable row level security;
-- No public policies: all access goes through the trusted Express backend.
