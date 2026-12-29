-- Private contribution ledger for Chandelier NSE.
-- Run this once in Supabase Dashboard -> SQL Editor.

create table if not exists public.contributions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete restrict,
  user_email text not null,
  amount_paise integer not null check (amount_paise between 100 and 5000),
  currency text not null default 'INR' check (currency = 'INR'),
  razorpay_order_id text not null unique,
  razorpay_payment_id text not null unique,
  status text not null check (status = 'captured'),
  created_at timestamptz not null default now()
);

create index if not exists contributions_created_at_idx
  on public.contributions (created_at desc);
create index if not exists contributions_user_id_idx
  on public.contributions (user_id);

alter table public.contributions enable row level security;

-- No policies are created: regular signed-in users cannot read or modify the ledger.
-- The verify-payment Edge Function writes using the server-only service-role key.
revoke all on table public.contributions from anon, authenticated;
grant all on table public.contributions to service_role;
