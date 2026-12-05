"use client";
import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

export function RedbarkSync() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [retryAt, setRetryAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const stop = useRef(false);
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => { clearInterval(timer); stop.current = true; };
  }, []);
  const seconds = Math.max(0, Math.ceil((retryAt - now) / 1000));
  async function run() {
    if (busy || seconds > 0) return;
    stop.current = false; setBusy(true); setMessage("Checking saved sync progress…");
    try {
      for (;;) {
        const res = await fetch("/api/bank/redbark", { method: "POST" });
        const b = await res.json().catch(() => { throw new Error("Server did not return sync status. Progress is saved; try again later."); });
        const next = b.retryAt ? Date.parse(b.retryAt) : 0;
        if (Number.isFinite(next)) setRetryAt(next);
        if (!res.ok) throw new Error(b.error || "Could not sync Redbark. Retry to resume.");
        setMessage(b.message || "Syncing Redbark…");
        router.refresh();
        if (!b.pending) break;
        if (stop.current) { setMessage("Sync paused. Click Sync Redbark to resume saved progress."); break; }
        // Never issue another page before the server's persisted retry time.
        while (!stop.current && Date.now() < next) await new Promise(r => setTimeout(r, 500));
        if (stop.current) { setMessage("Sync paused. Click Sync Redbark to resume saved progress."); break; }
      }
    } catch (e) { setMessage(e instanceof Error ? e.message : "Sync failed. Retry to resume saved progress."); }
    finally { setBusy(false); }
  }
  return <div className="space-y-2">
    <div className="flex gap-2">
      <button className="btn" disabled={busy || seconds > 0} onClick={run}>{busy ? "Syncing Redbark…" : seconds > 0 ? "Retry in " + seconds + "s" : "Sync Redbark"}</button>
      {busy && <button className="btn" onClick={() => { stop.current = true; setMessage("Pausing after the current page is saved…"); }}>Pause sync</button>}
    </div>
    {message && <p role="status" className="text-sm text-muted max-w-lg">{message}</p>}
  </div>;
}
