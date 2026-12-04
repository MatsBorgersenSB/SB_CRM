"use client";

import { useEffect, useState } from "react";
import { MeetingBriefing } from "@/components/m365/meeting-briefing";
import { OutlookAppointmentLinkPanel } from "@/components/m365/outlook-appointment-link-panel";
import { OutlookConnectCard } from "@/components/m365/outlook-connect-action";
import { openOutlookSignInDialog } from "@/components/m365/outlook-auth-gate";
import {
  buildSmartCrmUrl,
  resolveOutlookAppointmentContext,
  subscribeOutlookMailboxItemChanged,
  type OutlookAppointmentContext,
} from "@/lib/m365/outlook-context";
import { useOutlookM365PaneLoad } from "@/hooks/use-outlook-m365-pane-load";
import type { M365MeetingBriefingPayload } from "@/types/m365";

export function OutlookMeetingBriefingPane() {
  const { state, resolvedEmail } = useOutlookM365PaneLoad<M365MeetingBriefingPayload>({
    apiPath: "/api/m365/meeting-briefing",
    expectedKind: "meeting-briefing",
    emptyMessage: "Open a meeting or email with a known contact to prepare your briefing.",
    errorMessage: "Unable to load meeting briefing.",
    unexpectedPayloadMessage: "Unexpected intelligence payload.",
  });

  const [appointment, setAppointment] = useState<OutlookAppointmentContext | null>(null);
  const [contextTick, setContextTick] = useState(0);

  useEffect(() => {
    let active = true;
    const refreshContext = () => {
      void resolveOutlookAppointmentContext().then((ctx) => {
        if (active) setAppointment(ctx);
      });
    };
    refreshContext();

    let unsubscribe: (() => void) | undefined;
    void subscribeOutlookMailboxItemChanged(() => {
      refreshContext();
    }).then((unsub: () => void) => {
      if (active) unsubscribe = unsub;
      else unsub?.();
    });

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [contextTick]);

  const isAppointment = Boolean(appointment?.isAppointment);

  if (state.status === "auth-required") {
    return (
      <div className="flex h-[100dvh] flex-col justify-center bg-white px-6">
        <OutlookConnectCard
          detail={state.message}
          onConnect={() => {
            void openOutlookSignInDialog(() => {
              window.location.reload();
            });
          }}
        />
      </div>
    );
  }

  if (isAppointment) {
    return (
      <div className="flex h-[100dvh] flex-col overflow-hidden bg-white">
        <OutlookAppointmentLinkPanel
          eventId={appointment?.eventId ?? null}
          outlookHost={appointment?.outlookHost}
          isUnsavedDraft={appointment?.isUnsavedDraft}
          onRetryContext={() => setContextTick((v) => v + 1)}
        />
        <div className="min-h-0 flex-1 overflow-y-auto">
          {state.status === "loading" ? (
            <div className="px-4 py-6">
              <p className="text-[12px] text-carbon-blue/50">Loading meeting context…</p>
            </div>
          ) : state.status === "ready" ? (
            <MeetingBriefing payload={state.payload} variant="outlook" isAppointment />
          ) : (
            <div className="px-4 py-5">
              <p className="text-[10px] font-semibold uppercase tracking-[0.14em] text-carbon-blue/55">
                Meeting Briefing
              </p>
              <p className="mt-1.5 text-[12px] leading-relaxed text-carbon-blue/65">
                {state.status === "not-found"
                  ? "No existing CRM briefing for these attendees yet. You can link this meeting above or add new contacts."
                  : state.status === "error"
                    ? state.message
                    : "Link this meeting above to share it in SmartCRM."}
              </p>
              {resolvedEmail ? (
                <p className="mt-2 text-[11px] text-carbon-blue/50">{resolvedEmail}</p>
              ) : null}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (state.status === "loading") {
    return (
      <div className="flex h-[100dvh] items-center justify-center bg-white px-6">
        <p className="text-[13px] text-carbon-blue/50">Preparing meeting briefing…</p>
      </div>
    );
  }

  if (state.status === "error") {
    return (
      <div className="flex h-[100dvh] flex-col justify-center bg-white px-6">
        <p className="text-sm font-semibold text-carbon-blue">SmartCRM unavailable</p>
        <p className="mt-1 text-[12px] text-carbon-blue/50">{state.message}</p>
      </div>
    );
  }

  if (state.status === "not-found" && resolvedEmail) {
    return (
      <div className="flex h-[100dvh] flex-col justify-center bg-white px-6">
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-upcycle-orange">
          SmartCRM · Meeting Briefing
        </p>
        <p className="mt-2 text-sm font-semibold text-carbon-blue">Not ready to brief</p>
        <p className="mt-1 text-[12px] leading-relaxed text-carbon-blue/50">
          This contact is not currently in SmartCRM. Add them from the Relationship Card first.
        </p>
        {resolvedEmail ? (
          <p className="mt-3 text-[11px] text-carbon-blue/50">{resolvedEmail}</p>
        ) : null}
      </div>
    );
  }

  if (state.status === "empty") {
    return (
      <div className="flex h-[100dvh] flex-col justify-center bg-white px-6">
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-upcycle-orange">
          SmartCRM · Meeting Briefing
        </p>
        <p className="mt-2 text-sm font-semibold text-carbon-blue">Not ready to brief</p>
        <p className="mt-1 text-[12px] leading-relaxed text-carbon-blue/50">{state.message}</p>
        {resolvedEmail ? (
          <p className="mt-3 text-[11px] text-carbon-blue/50">{resolvedEmail}</p>
        ) : null}
        <a
          href={buildSmartCrmUrl("/companies")}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-4 text-[11px] font-semibold uppercase tracking-wider text-upcycle-orange hover:underline"
        >
          Open SmartCRM
        </a>
      </div>
    );
  }

  if (state.status === "ready") {
    return <MeetingBriefing payload={state.payload} variant="outlook" />;
  }

  return null;
}
