-- Kshema accounts: one row of records per account. Paste into Supabase > SQL Editor and run (running it again is safe).
create table if not exists public.records (
  user_id uuid primary key references auth.users (id) on delete cascade,
  data jsonb not null,
  updated_at timestamptz not null default now()
);

-- Row-level security: each signed-in account can read and change only its own row.
alter table public.records enable row level security;

drop policy if exists "read own records" on public.records;
create policy "read own records" on public.records for select using (auth.uid() = user_id);
drop policy if exists "add own records" on public.records;
create policy "add own records" on public.records for insert with check (auth.uid() = user_id);
drop policy if exists "change own records" on public.records;
create policy "change own records" on public.records for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists "delete own records" on public.records;
create policy "delete own records" on public.records for delete using (auth.uid() = user_id);

-- Added 1 Dec 2026. The whole file is safe to run again. The database stamps every save with its own clock, so a phone whose
-- clock is wrong can't make an old save look new (devices only save over the version they last saw).
create or replace function public.records_touch() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  return new;
end $$;
drop trigger if exists records_touch on public.records;
create trigger records_touch before insert or update on public.records
  for each row execute function public.records_touch();

-- One account's records stay under 2 MB, so nobody can fill the free database through the public key.
alter table public.records drop constraint if exists records_size;
alter table public.records add constraint records_size check (pg_column_size(data) < 2000000);
