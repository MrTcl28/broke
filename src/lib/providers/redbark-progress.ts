import { accountRow, transactionRow, readPage, type RedbarkAccount, type RedbarkBalance, type RedbarkTransaction } from "./redbark.ts";
import type { FeedAccount, FeedTxn } from "./feeds";

export type Progress = {
  phase: "accounts" | "balances" | "transactions" | "done";
  path: string;
  startedAt: string;
  since: string;
  accounts: RedbarkAccount[];
  index: number;
  processed: number;
  skipped: number;
  unavailableBalances: number;
};
export function beginProgress(cursor: string | null, now = Date.now()): Progress {
  const last = cursor ? Date.parse(cursor) : NaN;
  const since = Number.isFinite(last) ? Math.min(now, last) - 14 * 86400000 : now - 90 * 86400000;
  return { phase: "accounts", path: "accounts?limit=100", startedAt: new Date(now).toISOString(), since: new Date(since).toISOString().slice(0, 10), accounts: [], index: 0, processed: 0, skipped: 0, unavailableBalances: 0 };
}
const transactionsPath = (s: Progress) => `transactions?account=${encodeURIComponent(s.accounts[s.index].id)}&from=${s.since}&include_pending=false&limit=100`;
type Save = (accounts: FeedAccount[], txns: FeedTxn[]) => Promise<unknown>;

// One API page per invocation. Only advance after the rows were saved successfully.
// If a request or save fails, the caller keeps its previous persisted state.
export async function advanceProgress(previous: Progress, key: string, save: Save, f: typeof fetch = fetch) {
  const s = structuredClone(previous);
  let nextAllowedAt = new Date().toISOString();
  if (s.phase === "accounts") {
    const page = await readPage<RedbarkAccount>(s.path, key, f);
    const eligible = page.data.filter(a => a.category === "banking" && a.status === "available");
    if (eligible.length) await save(eligible.map(a => accountRow(a)), []);
    s.accounts = [...new Map([...s.accounts, ...eligible].map(a => [a.id, a])).values()];
    s.skipped += page.data.length - eligible.length;
    if (page.next) s.path = page.next;
    else {
      if (!s.accounts.length) throw new Error("No available banking accounts in Redbark. Check consent and account status there.");
      s.phase = "balances";
      s.path = `balances?${s.accounts.map(a => `account=${encodeURIComponent(a.id)}`).join("&")}`;
    }
    nextAllowedAt = page.nextAllowedAt;
  } else if (s.phase === "balances") {
    // One bulk request replaces six individual balance requests for six accounts.
    const page = await readPage<RedbarkBalance>(s.path, key, f);
    const rows = page.data.flatMap(b => {
      const a = s.accounts.find(a => a.id === b.account);
      if (!a) throw new Error("Redbark returned an unexpected balance account.");
      if (!b.current || b.freshness === "unavailable") { s.unavailableBalances++; return []; }
      return [accountRow(a, b)];
    });
    if (rows.length) await save(rows, []);
    if (page.next) s.path = page.next;
    else { s.phase = "transactions"; s.path = transactionsPath(s); }
    nextAllowedAt = page.nextAllowedAt;
  } else if (s.phase === "transactions") {
    const account = s.accounts[s.index];
    const page = await readPage<RedbarkTransaction>(s.path, key, f);
    if (page.data.some(t => t.account !== account.id)) throw new Error("Redbark returned transactions for an unexpected account.");
    const rows = [...new Map(page.data.filter(t => t.status === "posted").map(t => [t.id, transactionRow(t)])).values()];
    if (rows.length) await save([], rows);
    s.processed += rows.length;
    if (page.next) s.path = page.next;
    else if (++s.index < s.accounts.length) s.path = transactionsPath(s);
    else { s.phase = "done"; s.path = ""; }
    nextAllowedAt = page.nextAllowedAt;
  }
  return { state: s, nextAllowedAt };
}
export function progressMessage(s: Progress) {
  if (s.phase === "accounts") return `Finding bank accounts (${s.accounts.length} saved).`;
  if (s.phase === "balances") return `Saved ${s.accounts.length} accounts. Reading balances.`;
  if (s.phase === "transactions") return `Reading transactions for account ${s.index + 1} of ${s.accounts.length}. ${s.processed} rows processed.`;
  return `Synced ${s.accounts.length} banking accounts and processed ${s.processed} transactions.${s.skipped ? ` ${s.skipped} unavailable or non-banking accounts skipped.` : ""}${s.unavailableBalances ? ` ${s.unavailableBalances} balances could not be refreshed; previous balances were kept.` : ""}`;
}
