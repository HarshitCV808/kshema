-- Kshema accounts: one row of records per account. Paste into Supabase > SQL Editor and run once.
create table if not exists public.records (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- Row-level security: each signed-in account can read and change only its own row.
alter table public.records enable row level security;

create policy "read own records" on public.records for select using (auth.uid() = user_id);
create policy "add own records" on public.records for insert with check (auth.uid() = user_id);
create policy "change own records" on public.records for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "delete own records" on public.records for delete using (auth.uid() = user_id);
