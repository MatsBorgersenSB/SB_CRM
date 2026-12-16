"use client";

import { useEffect, useRef } from "react";
import {
  WORKSPACE_SECTION_JUMP_EVENT,
  jumpToWorkspaceSection,
  type WorkspaceSectionJumpDetail,
} from "@/lib/workspace-section-jump";

/**
 * When a sticky section jump targets content that only exists in another
 * mission-control view, switch the view first, then re-jump after mount.
 */
export function useWorkspaceSectionViewJump<TView extends string>({
  missionView,
  setMissionView,
  sectionViews,
}: {
  missionView: TView;
  setMissionView: (view: TView) => void;
  sectionViews: Readonly<Record<string, TView>>;
}) {
  const pendingJumpRef = useRef<string | null>(null);

  useEffect(() => {
    if (typeof window === "undefined") return;

    const onJump = (event: Event) => {
      const id = (event as CustomEvent<WorkspaceSectionJumpDetail>).detail?.id;
      if (!id || id === "top") return;
      const needed = sectionViews[id];
      if (!needed || needed === missionView) return;
      pendingJumpRef.current = id;
      setMissionView(needed);
    };

    window.addEventListener(WORKSPACE_SECTION_JUMP_EVENT, onJump);
    return () => window.removeEventListener(WORKSPACE_SECTION_JUMP_EVENT, onJump);
  }, [missionView, sectionViews, setMissionView]);

  useEffect(() => {
    const id = pendingJumpRef.current;
    if (!id) return;
    if (sectionViews[id] !== missionView) return;
    pendingJumpRef.current = null;
    const timer = window.setTimeout(() => {
      jumpToWorkspaceSection(id, { updateHash: false });
    }, 80);
    return () => window.clearTimeout(timer);
  }, [missionView, sectionViews]);
}
