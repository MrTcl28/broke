import { NextResponse } from "next/server";
import { ownerMatches } from "@/lib/providers/redbark";
import { syncRedbark, ITEM_COLS } from "@/lib/sync";
import { saveFoundRecurring } from "@/lib/recurring-save";
import { createClient } from "@/utils/supabase/server";
import { createAdminClient } from "@/utils/supabase/admin";

export const runtime = "nodejs";
export const maxDuration = 60;
export async function POST(request: Request) {
  if (request.headers.get("origin") !== new URL(request.url).origin) return NextResponse.json({ error: "Invalid request origin." }, { status: 403 });
  const { data: { user } } = await (await createClient()).auth.getUser();
  if (!user) return NextResponse.json({ error: "Sign in first." }, { status: 401 });
  if (!ownerMatches(user.email)) return NextResponse.json({ error: "This login is not the configured Redbark owner." }, { status: 403 });
  if (!process.env.REDBARK_API_KEY) return NextResponse.json({ error: "Redbark is not configured." }, { status: 503 });
  const db = createAdminClient();
  try {
    // This stable item holds no API key. Other logins cannot attach the server's feed.
    const { data: item, error } = await db.from("plaid_items").upsert({ user_id: user.id, provider: "redbark", plaid_item_id: `redbark:${user.id}`, institution_name: "Redbark", access_token: null }, { onConflict: "plaid_item_id" }).select(ITEM_COLS).single();
    if (error) throw new Error("Could not prepare Redbark. Check that database migrations completed.");
    const result = await syncRedbark(item);
    await saveFoundRecurring(user.id).catch(() => {});
    return NextResponse.json({ ok: true, ...result }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    // Provider code exposes only fixed messages, never response bodies or authentication headers.
    console.error("[broke] Redbark sync failed");
    return NextResponse.json({ error: e instanceof Error ? e.message : "Redbark sync failed. Retry later." }, { status: 502 });
  }
}
