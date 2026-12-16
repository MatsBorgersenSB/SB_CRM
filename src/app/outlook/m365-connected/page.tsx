"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { markOutlookPaneReady } from "@/lib/outlook-addin-shell";
import { messageParentSafe } from "@/lib/outlook-office";

type CompleteState =
  | { status: "working" }
  | { status: "done" }
  | { status: "error"; message: string };

/**
 * Office Dialog landing after Microsoft 365 Graph OAuth from the task pane.
 * Tokens are already stored against the signed-in user by /api/auth/m365/callback.
 * messageParent tells the task pane to reload; then close the dialog.
 */
function OutlookM365ConnectedInner() {
  const searchParams = useSearchParams();
  const [state, setState] = useState<CompleteState>({ status: "working" });

  useEffect(() => {
    markOutlookPaneReady();
    let cancelled = false;

    void (async () => {
      const reason = searchParams.get("reason")?.trim();
      const connected = searchParams.get("m365")?.trim() === "connected";
      if (!connected) {
        if (!cancelled) {
          setState({
            status: "error",
            message: reason || "Microsoft 365 connection did not finish.",
          });
        }
        const payload = JSON.stringify({
          type: "m365-error",
          reason: reason || "not_connected",
        });
        await messageParentSafe(payload);
        return;
      }

      const payload = JSON.stringify({
        type: "m365-connected",
        integrationId: searchParams.get("integrationId")?.trim() || undefined,
      });
      const sent = await messageParentSafe(payload);
      if (!sent) {
        window.location.replace("/m365-preview?m365=connected");
        return;
      }
      if (!cancelled) setState({ status: "done" });
      window.setTimeout(() => {
        try {
          window.close();
        } catch {
          /* parent closes via dialog.close() */
        }
      }, 400);
    })();

    return () => {
      cancelled = true;
    };
  }, [searchParams]);

  return (
    <div className="flex min-h-[100dvh] items-center justify-center bg-white px-6">
      <div className="max-w-sm text-center">
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-upcycle-orange">
          SmartCRM
        </p>
        {state.status === "working" ? (
          <p className="mt-2 text-sm text-carbon-blue/70">Finishing Microsoft 365…</p>
        ) : null}
        {state.status === "done" ? (
          <p className="mt-2 text-sm font-semibold text-carbon-blue">
            Connected. You can close this window.
          </p>
        ) : null}
        {state.status === "error" ? (
          <>
            <p className="mt-2 text-sm font-semibold text-carbon-blue">Could not connect</p>
            <p className="mt-1 text-[12px] text-carbon-blue/55">{state.message}</p>
          </>
        ) : null}
      </div>
    </div>
  );
}

export default function OutlookM365ConnectedPage() {
  return (
    <Suspense
      fallback={
        <div className="flex min-h-[100dvh] items-center justify-center bg-white px-6">
          <p className="text-[13px] text-carbon-blue/50">Finishing Microsoft 365…</p>
        </div>
      }
    >
      <OutlookM365ConnectedInner />
    </Suspense>
  );
}
