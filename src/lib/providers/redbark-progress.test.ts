import assert from "node:assert/strict";
import { advanceProgress, beginProgress } from "./redbark-progress.ts";
import { RedbarkError, readPage, retryTime } from "./redbark.ts";

const now = Date.parse("2026-12-06T00:00:00Z");
assert.equal(beginProgress(null, now).since, "2026-09-07");
assert.equal(beginProgress("2026-12-01T00:00:00Z", now).since, "2026-11-17");
assert.equal(Date.parse(retryTime(new Headers({ "retry-after": "120" }), now)), now + 120000);
assert.equal(Date.parse(retryTime(new Headers({ "retry-after": "Sun, 06 Dec 2026 00:05:00 GMT" }), now)), now + 300000);
assert.equal(Date.parse(retryTime(new Headers({ "x-ratelimit-reset": String((now + 180000) / 1000) }), now)), now + 180000);
assert.equal(Date.parse(retryTime(new Headers(), now)), now + 60000);

const accounts = Array.from({ length: 6 }, (_, i) => ({ id: "acct_" + i, connection: "conn_1", category: "banking", name: "Bank", nickname: null, type: "SAVINGS", account_number: "***1234", currency: "aud", status: "available" }));
const requests: string[] = [];
const savedAccounts = new Map();
const savedTxns = new Map();
const save = async (as: { plaid_account_id: string }[], ts: { plaid_transaction_id: string }[]) => {
  as.forEach(a => savedAccounts.set(a.plaid_account_id, a));
  ts.forEach(t => savedTxns.set(t.plaid_transaction_id, t));
};
let rateLimit = false;
const mock: typeof fetch = async (input, init) => {
  const u = new URL(String(input));
  requests.push(u.pathname + u.search);
  assert.equal(new Headers(init?.headers).get("authorization"), "Bearer test-only");
  if (u.pathname.endsWith("accounts")) return Response.json({ data: accounts, next_page_url: null });
  if (u.pathname.endsWith("balances")) {
    assert.equal(u.searchParams.getAll("account").length, 6);
    return Response.json({ data: accounts.map((a, i) => ({ account: a.id, current: i === 0 ? null : { amount: 5000, currency: "aud" }, available: null, freshness: i === 0 ? "unavailable" : "fresh" })), next_page_url: null });
  }
  if (rateLimit) return new Response("do not log private response data", { status: 429, headers: { "retry-after": "180" } });
  const account = u.searchParams.get("account") ?? "acct_0";
  const secondPage = u.searchParams.get("page") === "two";
  return Response.json({ data: [{ id: account + (secondPage ? "_2" : "_1"), account, date: "2026-12-01", status: "posted", description: "Expense", merchant_name: null, amount: { amount: -1234, currency: "aud" } }], next_page_url: account === "acct_0" && !secondPage ? "https://api.redbark.com/v2/transactions?account=acct_0&page=two" : null });
};
let state = beginProgress(null, now);
state = (await advanceProgress(state, "test-only", save, mock)).state;
assert.equal(state.phase, "balances");
assert.equal(savedAccounts.size, 6, "accounts are stored before any history is requested");
state = (await advanceProgress(state, "test-only", save, mock)).state;
assert.equal(state.unavailableBalances, 1);
assert.equal(state.phase, "transactions", "one unavailable balance must not block history");
state = (await advanceProgress(state, "test-only", save, mock)).state;
assert.equal(state.index, 0);
assert.ok(state.path.includes("page=two"));
const snapshot = JSON.stringify(state);
rateLimit = true;
const countBefore = requests.length;
await assert.rejects(() => advanceProgress(state, "test-only", save, mock), e => e instanceof RedbarkError && e.status === 429 && !!e.retryAt && !e.message.includes("private"));
assert.equal(requests.length - countBefore, 1, "429 makes exactly one request, with no retry storm");
assert.equal(JSON.stringify(state), snapshot, "failure does not advance the saved cursor");
assert.equal(savedTxns.size, 1, "previously saved page survives failure");
rateLimit = false;
while (state.phase !== "done") state = (await advanceProgress(state, "test-only", save, mock)).state;
assert.equal(savedTxns.size, 7);
assert.equal(requests.filter(p => p.startsWith("/v2/accounts")).length, 1, "resume does not repeat account discovery");
assert.equal(requests.filter(p => p.startsWith("/v2/balances")).length, 1, "six accounts use one balance request");
const initial = beginProgress(null, now);
await assert.rejects(() => advanceProgress(initial, "test-only", async () => { throw new Error("database unavailable"); }, mock), /database unavailable/);
assert.equal(initial.accounts.length, 0, "failed save never advances progress");
await assert.rejects(() => readPage("accounts", "test-only", async () => Response.json({ data: [], next_page_url: "https://api.redbark.com/v2/api_keys" })), /pagination/);
console.log("Redbark progress: six accounts, bulk balances, persisted-page resume, unavailable balance, retry timing and single-attempt 429 checks passed.");
