-- Room Rise parent-managed accounts and cloud profile saves.
-- Apply this migration in the Supabase SQL editor before enabling account sync.
-- The parent/guardian owns the account; player profiles contain no child email address.

create table if not exists public.player_profiles (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  username text not null check (char_length(username) between 3 and 16),
  age_tier text not null check (age_tier in ('under-9', '9-12', '13+')),
  save_data jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists player_profiles_owner_updated_idx
  on public.player_profiles (owner_id, updated_at desc);

create or replace function public.set_player_profiles_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

drop trigger if exists player_profiles_updated_at on public.player_profiles;
create trigger player_profiles_updated_at
before update on public.player_profiles
for each row execute function public.set_player_profiles_updated_at();

alter table public.player_profiles enable row level security;

drop policy if exists "Parents can read their own player profiles" on public.player_profiles;
create policy "Parents can read their own player profiles"
  on public.player_profiles for select
  to authenticated
  using ((select auth.uid()) = owner_id);

drop policy if exists "Parents can create their own player profiles" on public.player_profiles;
create policy "Parents can create their own player profiles"
  on public.player_profiles for insert
  to authenticated
  with check ((select auth.uid()) = owner_id);

drop policy if exists "Parents can update their own player profiles" on public.player_profiles;
create policy "Parents can update their own player profiles"
  on public.player_profiles for update
  to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

drop policy if exists "Parents can delete their own player profiles" on public.player_profiles;
create policy "Parents can delete their own player profiles"
  on public.player_profiles for delete
  to authenticated
  using ((select auth.uid()) = owner_id);

grant select, insert, update, delete on public.player_profiles to authenticated;
