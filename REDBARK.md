# Redbark bank sync

This personal-site integration reads existing banking connections from Redbark v2 (API release `2026-10-01.wattle`). It does not initiate bank consent, make payments or send data to the original app author.

## Netlify configuration

Set these Production environment variables, available to Builds and Functions:

- `REDBARK_API_KEY`: the read-only Redbark key. Mark it secret. Required permission: read financial data (`data:read`). Connection/category read permissions are harmless but not required by this implementation.
- `REDBARK_OWNER_EMAIL`: the exact email used to sign in to broke. Other logins cannot use this server key. If unset, access fails closed and the button is hidden.

Deploy the code. Existing auto-migrations must apply `0032_redbark.sql`; this extends the provider constraint without replacing data or ownership policies. Supabase must already be connected.

## Use

Sign in as the owner, open Accounts and press **Sync Redbark**. It reads available banking accounts, current/available balances and posted transactions (initially up to two years, subject to bank availability). Later syncs overlap the last checkpoint by 14 days. Imports store stable Redbark IDs under a prefix to prevent duplicates. Re-syncs preserve transaction categories, custom names, notes and tags. Bank debt balances are normalised to positive amounts owed; transaction signs are reversed to match broke's positive-expense convention. Currency minor units are converted before storage.

Use this button again to refresh. This version does not schedule background imports. Redbark is excluded from the existing Plaid automatic sync path. No local computer or CLI helper is needed to run the deployed integration.

The initial version imports banking only; brokerage accounts/holdings/trades are skipped. Accounts that are syncing or unavailable are skipped and reported. It does not remove past transactions missing from later API responses. Pending entries are excluded. Redbark category IDs are not mapped to broke categories: new outflows default to Other unless existing user rules apply. Imports from CSV or another bank provider are not automatically deduplicated against Redbark: use one import source per account.

All provider data is fetched before account/transaction writes begin. A failed database write can still leave a partial import; rerunning is safe by stable IDs. Concurrent fresh imports use conflict-ignore writes so they do not reset existing edits. Counts describe rows processed and may overstate newly inserted rows if two syncs overlap. A sync has a 45-second API budget and bounded pagination; very large histories may need a later incremental/backfill feature.

## Validation

`node --experimental-strip-types src/lib/providers/redbark.test.ts` exercises signed currency conversion, account mapping, owner checks, pending exclusion, pagination and refusal to forward credentials to other hosts. `npm run build` checks the app's compilation, lint and types. These checks do not substitute for a live bank import; the key is only in Netlify and was not used during development.

For first live validation, sync, compare one account balance and an expense/income against Redbark, edit a transaction note/category, then sync again. Check that the count of transactions is stable and your edits remain.
