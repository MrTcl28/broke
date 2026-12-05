// Redbark v2, release 2026-10-01.wattle. API key stays on the server.
import type { FeedAccount, FeedTxn } from "./feeds";

export type Money = { amount: number; currency: string } | null;
export type RedbarkAccount = { id: string; connection: string; category: string; name: string; nickname: string | null; type: string; account_number: string | null; currency: string; status: string };
export type RedbarkBalance = { account: string; current: Money; available: Money; freshness: string | null };
export type RedbarkTransaction = { id: string; account: string; status: string; date: string; description: string; amount: Money; merchant_name: string | null };
const BASE = "https://api.redbark.com/v2/";
export const ownerMatches = (email?: string | null, owner = process.env.REDBARK_OWNER_EMAIL) => !!email && !!owner?.trim() && email.toLowerCase() === owner.trim().toLowerCase();

export function major(m: Money): number | null {
  if (!m) return null;
  if (!Number.isSafeInteger(m.amount) || !/^[a-z]{3}$/i.test(m.currency)) throw new Error("Redbark returned an invalid amount.");
  const digits = new Intl.NumberFormat("en", { style: "currency", currency: m.currency }).resolvedOptions().maximumFractionDigits;
  return m.amount / 10 ** (digits ?? 2);
}
export function accountRow(a: RedbarkAccount, b?: RedbarkBalance): FeedAccount {
  const t = a.type.toLowerCase();
  const type = /credit.?card|cred_and_chrg|^credit$/.test(t) ? "credit" : /loan|mortgage/.test(t) ? "loan" : "depository";
  const current = b?.freshness === "unavailable" ? null : major(b?.current ?? null);
  return { plaid_account_id: `redbark:${a.id}`, name: a.nickname || a.name, official_name: a.name, mask: a.account_number?.slice(-4) || null,
    type, subtype: a.type, current_balance: current === null ? null : type === "credit" || type === "loan" ? Math.abs(current) : current,
    available_balance: major(b?.available ?? null), credit_limit: null, currency: a.currency.toUpperCase() };
}
export function transactionRow(t: RedbarkTransaction): FeedTxn {
  const amount = major(t.amount);
  if (amount === null || !/^\d{4}-\d{2}-\d{2}$/.test(t.date)) throw new Error("Redbark returned an invalid transaction.");
  return { plaid_transaction_id: `redbark:${t.id}`, account_ref: `redbark:${t.account}`, date: t.date, amount: -amount,
    name: t.description, merchant_name: t.merchant_name, logo_url: null, pending: false, plaid_category: null };
}
// Never send the key to an arbitrary pagination URL, or follow a redirect.
export function pageUrl(path: string) {
  const url = new URL(path, BASE);
  if (url.origin !== "https://api.redbark.com" || !url.pathname.startsWith("/v2/") || url.username || url.password) throw new Error("Invalid Redbark pagination URL.");
  return url;
}
export async function list<T>(path: string, key: string, f: typeof fetch = fetch): Promise<T[]> {
  const result: T[] = [];
  const visited = new Set<string>();
  let next: string | null = path;
  while (next) {
    const url = pageUrl(next).href;
    if (visited.has(url) || visited.size >= 100) throw new Error("Redbark history is too large for one sync. Contact the site owner.");
    visited.add(url);
    const res = await f(url, { headers: { Authorization: `Bearer ${key}`, "Redbark-Version": "2026-10-01.wattle" }, cache: "no-store", redirect: "error", signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(res.status === 429 ? "Redbark rate limit reached. Wait before syncing again." : res.status === 401 || res.status === 403 ? "Redbark rejected API access. Check the key, permissions and plan." : `Redbark request failed (${res.status}). Try again later.`);
    const body = await res.json() as { data?: T[]; next_page_url?: string | null };
    if (!Array.isArray(body.data) || (body.next_page_url != null && typeof body.next_page_url !== "string")) throw new Error("Unexpected Redbark response.");
    result.push(...body.data);
    next = body.next_page_url ?? null;
  }
  return result;
}
export async function redbarkData(key: string, since: string, f: typeof fetch = fetch) {
  const deadline = AbortSignal.timeout(45000);
  const request: typeof fetch = (url, init) => f(url, { ...init, signal: AbortSignal.any([deadline, ...(init?.signal ? [init.signal] : [])]) });
  const all = await list<RedbarkAccount>("accounts?limit=100", key, request);
  const eligible = all.filter(a => a.category === "banking" && a.status === "available");
  if (!eligible.length) throw new Error("No available banking accounts in Redbark. Check bank consent and try again later.");
  const accounts: FeedAccount[] = [];
  const txns: FeedTxn[] = [];
  for (const a of eligible) {
    const balances = await list<RedbarkBalance>(`balances?account=${encodeURIComponent(a.id)}`, key, request);
    const b = balances.find(b => b.account === a.id);
    if (!b?.current || b.freshness === "unavailable") throw new Error("A bank balance is unavailable. Try again later; no data was saved.");
    accounts.push(accountRow(a, b));
    const rows = await list<RedbarkTransaction>(`transactions?account=${encodeURIComponent(a.id)}&from=${encodeURIComponent(since.slice(0, 10))}&include_pending=false&limit=100`, key, request);
    for (const t of rows) {
      if (t.account !== a.id) throw new Error("Redbark returned an unexpected account.");
      if (t.status === "posted") txns.push(transactionRow(t));
    }
  }
  return { accounts, txns, skipped: all.length - eligible.length };
}
