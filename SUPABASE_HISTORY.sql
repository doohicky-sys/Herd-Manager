-- RECOMMENDED — run this once in Supabase → SQL Editor (safe to re-run).
--
-- WHY: the herd lives in ONE row that every save overwrites. If a stale or buggy
-- device ever writes bad data, the good version is gone for good — which is
-- exactly what happened on 6 Dec 2026. This keeps earlier versions of the row
-- on the SERVER, so you can always roll back, whatever any device does.
--
-- WHAT IT KEEPS: before an update replaces the row, the old version is copied to
-- public.herd_history if (a) it's been 1+ hour since the last copy, or (b) the
-- update would cut the herd by 3+ animals (the signature of a stale overwrite).
-- Only the newest 80 copies are kept (roughly a few MB in total).
--
-- NOT yet run against your database by me — run it, then use the checks at the bottom.

create table if not exists public.herd_history (
  id         bigserial primary key,
  saved_at   timestamptz not null default now(),
  rev        bigint,
  updated_at timestamptz,
  pig_count  int,
  data       jsonb not null
);

alter table public.herd_history enable row level security;
-- Signed-in users can READ history; nobody can write it through the API (only the trigger below can).
drop policy if exists "authenticated can read history" on public.herd_history;
create policy "authenticated can read history" on public.herd_history
  for select to authenticated using (true);

create or replace function public.herd_history_keep()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  last_at timestamptz;
  old_n   int;
  new_n   int;
begin
  select max(saved_at) into last_at from public.herd_history;
  old_n := coalesce(jsonb_array_length(old.data::jsonb -> 'pigs'), 0);
  new_n := coalesce(jsonb_array_length(new.data::jsonb -> 'pigs'), 0);
  if last_at is null or last_at < now() - interval '1 hour' or new_n <= old_n - 3 then
    insert into public.herd_history (rev, updated_at, pig_count, data)
    values (old.rev, old.updated_at, old_n, old.data::jsonb);
    delete from public.herd_history
     where id not in (select id from public.herd_history order by id desc limit 80);
  end if;
  return new;
end;
$$;

drop trigger if exists herd_history_keep on public.herd;
create trigger herd_history_keep
  before update on public.herd
  for each row execute function public.herd_history_keep();

-- ── Using it ───────────────────────────────────────────────────────────────
-- See what's saved (newest first):
--   select id, saved_at, rev, pig_count from public.herd_history order by id desc;
--
-- Roll the live herd back to one of them (replace 123 with the id you want).
-- It bumps rev by 1 so every device sees "changed" and pulls it:
--   update public.herd
--      set data = (select data from public.herd_history where id = 123),
--          rev = rev + 1,
--          updated_at = now()
--    where id = 1;
--
-- (If you also installed SUPABASE_REV_GUARD.sql, the rev + 1 above is exactly what it allows.)
