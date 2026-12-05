-- Server-only progress, shared cooldown and lease. No keys are stored here.
create table if not exists public.redbark_sync_state (
  user_id uuid primary key references auth.users on delete cascade,
  state jsonb,
  retry_until timestamptz,
  lease_until timestamptz,
  lease_token uuid
);
alter table public.redbark_sync_state enable row level security;
revoke all on public.redbark_sync_state from public, anon, authenticated;
grant all on public.redbark_sync_state to service_role;
