import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { ownerMatches, RedbarkError } from "@/lib/providers/redbark";
import { advanceProgress, beginProgress, progressMessage, type Progress } from "@/lib/providers/redbark-progress";
import { saveFeed, ITEM_COLS } from "@/lib/sync";
import { saveFoundRecurring } from "@/lib/recurring-save";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 60;
const reply = (body: object, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return reply({ error: "Invalid request origin." }, 403);
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) return reply({ error: "Sign in first." }, 401);
  if (!ownerMatches(user.email)) return reply({ error: "This login is not the configured Redbark owner." }, 403);
  const key = process.env.REDBARK_API_KEY;
  if (!key) return reply({ error: "Redbark is not configured." }, 503);
  const db = createAdminClient();
  const token = randomUUID();
  let leased = false;
  let phase = "setup";
  let savedState: Progress | null = null;
  try {
    const { error: initError } = await db.from("redbark_sync_state").upsert({ user_id: user.id }, { onConflict: "user_id", ignoreDuplicates: true });
    if (initError) throw new Error("Could not initialise sync progress. Check migration 0033 completed.");
    const now = new Date();
    const { data: job, error: leaseError } = await db.from("redbark_sync_state")
      .update({ lease_token: token, lease_until: new Date(now.getTime() + 75000).toISOString() })
      .eq("user_id", user.id).or("lease_until.is.null,lease_until.lt." + now.toISOString())
      .select("state, retry_until").maybeSingle();
    if (leaseError) throw new Error("Could not reserve sync progress. Try again later.");
    if (!job) return reply({ error: "Another Redbark sync is running. Wait before resuming.", retryAt: new Date(Date.now() + 10000).toISOString() }, 409);
    leased = true;
    savedState = job.state as Progress | null;
    if (job.retry_until && Date.parse(job.retry_until) > Date.now()) {
      return reply({ pending: true, message: savedState ? progressMessage(savedState) : "Waiting before the next Redbark request.", retryAt: job.retry_until }, 202);
    }
    const { data: item, error } = await db.from("plaid_items").upsert({ user_id: user.id, provider: "redbark", plaid_item_id: "redbark:" + user.id, institution_name: "Redbark", access_token: null }, { onConflict: "plaid_item_id" }).select(ITEM_COLS).single();
    if (error) throw new Error("Could not prepare Redbark. Check database migrations.");
    savedState = savedState ?? beginProgress(item.cursor);
    phase = savedState.phase;
    const { state, nextAllowedAt } = await advanceProgress(savedState, key, (accounts, txns) => saveFeed(item, accounts, txns, false));
    const done = state.phase === "done";
    if (done) {
      const { error: checkpointError } = await db.from("plaid_items").update({ cursor: state.startedAt, last_synced_at: new Date().toISOString(), status: "ok", error: null }).eq("id", item.id).eq("user_id", user.id);
      if (checkpointError) throw new Error("Could not save the sync checkpoint. Progress is preserved; retry safely.");
    }
    const { error: stateError } = await db.from("redbark_sync_state").update({ state: done ? null : state, retry_until: nextAllowedAt }).eq("user_id", user.id).eq("lease_token", token);
    if (stateError) throw new Error("Could not save sync progress. Retry safely; existing transactions will not be duplicated.");
    if (done) await saveFoundRecurring(user.id).catch(() => {});
    return reply({ ok: true, pending: !done, message: progressMessage(state), retryAt: done ? null : nextAllowedAt });
  } catch (e) {
    const rateLimited = e instanceof RedbarkError && e.status === 429;
    const retryAt = e instanceof RedbarkError ? e.retryAt : null;
    if (leased && savedState) {
      // Keep the failed page, not the next page, and respect cooldown across tabs and deployments.
      const { error } = await db.from("redbark_sync_state").update({ state: savedState, ...(retryAt ? { retry_until: retryAt } : {}) }).eq("user_id", user.id).eq("lease_token", token);
      if (error) console.error("[broke] Redbark progress could not be saved");
    }
    console.error("[broke] Redbark sync failed", { step: phase, status: e instanceof RedbarkError ? e.status : 502 });
    return reply({ error: e instanceof Error ? e.message : "Redbark sync failed. Saved progress will resume on retry.", retryAt }, rateLimited ? 429 : 502);
  } finally {
    if (leased) {
      const { error } = await db.from("redbark_sync_state").update({ lease_until: null, lease_token: null }).eq("user_id", user.id).eq("lease_token", token);
      if (error) console.error("[broke] Redbark sync lease could not be released");
    }
  }
}
