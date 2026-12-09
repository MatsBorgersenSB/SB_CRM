"use client";

export const WORKSPACE_SECTION_JUMP_EVENT = "smartcrm:workspace-section-jump";

export type WorkspaceSectionJumpDetail = {
  id: string;
};

/**
 * Smoothly scrolls to a living-workspace section, expanding any collapsible
 * `WorkspacePanel` with that id, flashing a subtle arrival highlight, and
 * keeping the URL hash shareable without polluting browser Back history.
 */
export function jumpToWorkspaceSection(
  id: string,
  options?: { updateHash?: boolean },
): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  const updateHash = options?.updateHash ?? true;

  if (id === "top") {
    window.dispatchEvent(
      new CustomEvent<WorkspaceSectionJumpDetail>(WORKSPACE_SECTION_JUMP_EVENT, {
        detail: { id: "top" },
      }),
    );
    const main = document.querySelector("main");
    if (main) {
      main.scrollTo({ top: 0, behavior: "smooth" });
    } else {
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    if (updateHash && window.location.hash) {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}`,
      );
    }
    return;
  }

  window.dispatchEvent(
    new CustomEvent<WorkspaceSectionJumpDetail>(WORKSPACE_SECTION_JUMP_EVENT, {
      detail: { id },
    }),
  );

  if (updateHash) {
    const nextHash = `#${id}`;
    if (window.location.hash !== nextHash) {
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}${nextHash}`,
      );
    }
  }

  // Wait one frame so a newly-expanded collapsible panel begins laying out
  // before the browser calculates scroll destination.
  window.requestAnimationFrame(() => {
    const el = document.getElementById(id);
    if (!el) return;
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  });
}
