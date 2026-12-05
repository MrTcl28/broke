"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";

export function RedbarkSync() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const router = useRouter();
  return <div className="space-y-2">
    <button className="btn" disabled={busy} onClick={async () => {
      setBusy(true); setMessage("");
      try {
        const res = await fetch("/api/bank/redbark", { method: "POST" });
        const b = await res.json();
        if (!res.ok) throw new Error(b.error || "Could not sync Redbark.");
        setMessage(`Synced ${b.accounts} banking accounts: ${b.added} new transactions, ${b.modified} updated.${b.skipped ? ` ${b.skipped} unavailable or non-banking accounts skipped.` : ""}`);
        router.refresh();
      } catch (e) { setMessage(e instanceof Error ? e.message : "Sync failed. Try again later."); }
      finally { setBusy(false); }
    }}>{busy ? "Syncing Redbark…" : "Sync Redbark"}</button>
    {message && <p role="status" className="text-sm text-muted max-w-lg">{message}</p>}
  </div>;
}
