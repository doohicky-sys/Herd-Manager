-- OPTIONAL but recommended: make the database itself refuse stale writes.
-- Run once in the Supabase dashboard → SQL Editor. Safe to re-run.
--
-- Since v46.9 the app already saves with one conditional UPDATE
--   UPDATE herd SET ... WHERE id = 1 AND rev = <revision I last saw>
-- so two simultaneous saves can't both win. This trigger adds a second,
-- server-side lock so even an OLD cached copy of the app (or any other client)
-- can't overwrite newer data with a stale revision:
--   * a normal save must advance `rev` by exactly 1;
--   * the app's quiet daily-snapshot sync (rev unchanged) is allowed only if
--     NOTHING except "snapshots" changed.
-- A refused write comes back as HTTP 400 "herd_rev_conflict …"; nothing is changed.
--
-- NOT yet run against your database by me — try it on a copy / in a quiet moment,
-- and check the two test queries at the bottom.

create or replace function public.herd_rev_guard()
returns trigger
language plpgsql
as $$
begin
  if new.rev = old.rev then
    if (new.data::jsonb - 'snapshots') is distinct from (old.data::jsonb - 'snapshots') then
      raise exception 'herd_rev_conflict: data changed without a revision bump'
        using errcode = 'P0001';
    end if;
  elsif new.rev <> old.rev + 1 then
    raise exception 'herd_rev_conflict: stale write (row is at rev %, write was for rev %)', old.rev, new.rev
      using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists herd_rev_guard on public.herd;
create trigger herd_rev_guard
  before update on public.herd
  for each row execute function public.herd_rev_guard();

-- Only one herd row should ever exist (the app always uses id = 1).
alter table public.herd drop constraint if exists herd_single_row;
alter table public.herd add constraint herd_single_row check (id = 1) not valid;

-- ── Checks (run each; expected result in the comment) ──────────────────────
-- 1) a stale write must FAIL:
--    update public.herd set rev = rev + 5 where id = 1;          -- ERROR herd_rev_conflict
-- 2) a normal +1 write must work (and you can put it back):
--    update public.herd set rev = rev + 1 where id = 1;          -- UPDATE 1
-- 3) sign-ups should be OFF: Authentication → Sign In / Providers → turn off
--    "Allow new users to sign up", so only your two accounts can ever sign in.
