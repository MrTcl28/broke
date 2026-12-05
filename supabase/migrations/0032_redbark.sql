-- Redbark reuses the bank-feed storage and existing ownership policies.
-- The API key remains in the hosting environment, never in these rows.
alter table public.plaid_items drop constraint if exists plaid_items_provider;
alter table public.plaid_items add constraint plaid_items_provider
  check (provider in ('plaid', 'akahu', 'enablebanking', 'basiq', 'belvo', 'redbark'));
