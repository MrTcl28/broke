# Redbark bank sync

## Configuration

Set Production variables in Netlify, available to Builds and Functions:

- REDBARK_API_KEY: your read-only Redbark key, marked secret. The data:read permission is required.
- REDBARK_OWNER_EMAIL: the exact email used to sign in to broke. Other logins cannot use this server key. If unset, the button is hidden and requests are denied.

Deploy the code. Auto-migrations must apply 0032_redbark.sql (provider support) and 0033_redbark_progress.sql (server-only progress/cooldown/lease). Existing data and ownership policies are preserved. No API key is stored in the database.

## Use

Sign in as the owner, open Accounts and press Sync Redbark. It saves available banking accounts immediately, reads balances through the bulk endpoint, and imports posted transactions one API page at a time. Initial history is 90 days, subject to bank availability; later completed imports overlap the previous checkpoint by 14 days. Earlier history is not imported by this version.

Each page is saved before the cursor advances. Retry resumes the failed page after a provider or database error. Stable prefixed IDs and conflict-ignore inserts prevent duplicate transactions and preserve existing user edits. Counts describe rows processed, including previously imported rows. Imports from CSV or other providers are not deduplicated against Redbark; use one source per account.

A shared server-side lease prevents concurrent requests from overlapping. Provider Retry-After / rate-limit reset times are stored in Supabase so another tab cannot bypass cooldown. The UI shows a countdown and lets you resume after a rate limit. Successful pages are paced at least three seconds apart, longer if Redbark reports an exhausted quota. There are no automatic retries within an API request. No browser tab must remain open for previously completed progress to be retained. To continue importing pages, leave the site open or return and press Sync again. Pause stops after the current page saves. This version has no scheduled imports and does not use a local computer helper.

Missing/unavailable balances do not erase stored balances or block transaction import. Non-banking and unavailable accounts are skipped. Pending transactions are excluded. Existing historical rows are not deleted if Redbark stops returning them. Category IDs are not mapped between the apps: new outflows default to Other unless existing user rules apply. Bank debt balances are positive amounts owed; transaction signs are converted to broke's positive-expense convention. Currency minor units are converted to major units.

## Privacy

Only the configured authenticated owner can sync. Browser code never receives the API key. Provider errors log only the step and status, not financial response bodies or authentication headers. The progress table denies public/anonymous/authenticated access and is read/written with the server service role only. This is a personal-site integration, not a multi-user Redbark connection system.

## Validation

- node --experimental-strip-types src/lib/providers/redbark.test.ts
- node --experimental-strip-types src/lib/providers/redbark-progress.test.ts
- TypeScript no-emit and ESLint checks on modified files.

The six-account fixture checks one bulk balance read, saved pages surviving a 429, resumption without repeating discovery, an unavailable balance, and Retry-After/reset parsing. No real API key is used in tests. Full production build verification was blocked by local Windows filesystem permissions; Netlify must complete its build. For first live validation, compare balances and a debit/credit with Redbark, edit a transaction note/category, sync again and verify no duplicates or lost edits.
