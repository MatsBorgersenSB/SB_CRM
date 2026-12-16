"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  WORKSPACE_SECTION_JUMP_EVENT,
  jumpToWorkspaceSection,
  type WorkspaceSectionJumpDetail,
} from "@/lib/workspace-section-jump";

export type WorkspaceSectionNavItem = {
  id: string;
  label: string;
  count?: number;
  shortcut?: string;
  /** Subtle indicator for sections that need attention. */
  dot?: boolean;
  /**
   * Mission-control view that must be active for this section to exist in the DOM.
   * Living workspaces listen for jumps and switch views when needed.
   */
  ensureView?: string;
};

function isTypingTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  if (target.isContentEditable) return true;
  const tag = target.tagName;
  return tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT";
}

function hasOpenModal(): boolean {
  if (typeof document === "undefined") return false;
  return Boolean(
    document.querySelector('[role="dialog"][aria-modal="true"], [aria-modal="true"]'),
  );
}

/**
 * Quiet, Apple-style segmented section rail for entity 360 sticky headers.
 * Scroll-spies the active section inside `<main>`, expands collapsible targets
 * on click, and supports `G` + key chords.
 */
export function WorkspaceSectionNav({
  items,
  ariaLabel = "Sections",
}: {
  items: WorkspaceSectionNavItem[];
  ariaLabel?: string;
}) {
  const [activeId, setActiveId] = useState<string | null>(null);
  const lockedUntilRef = useRef<number>(0);
  const chordArmedUntilRef = useRef<number>(0);

  const handleJump = useCallback((id: string) => {
    setActiveId(id === "top" ? null : id);
    // Lock scroll-spy briefly so the active pill glides straight to the target
    // without flickering through intermediate sections during smooth scroll.
    lockedUntilRef.current = performance.now() + 700;
    jumpToWorkspaceSection(id);
  }, []);

  // Stay in sync when any other trigger (breadcrumb top click, NBA action, deep link) jumps.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onJump = (event: Event) => {
      const id = (event as CustomEvent<WorkspaceSectionJumpDetail>).detail?.id;
      if (!id) return;
      setActiveId(id === "top" ? null : id);
      lockedUntilRef.current = performance.now() + 700;
    };
    window.addEventListener(WORKSPACE_SECTION_JUMP_EVENT, onJump);
    return () => window.removeEventListener(WORKSPACE_SECTION_JUMP_EVENT, onJump);
  }, []);

  // Scroll-spy against `<main>` (WorkspaceMain scrollport)
  useEffect(() => {
    if (items.length === 0 || typeof document === "undefined") return;
    const scrollRoot = document.querySelector("main");
    if (!scrollRoot) return;

    let rafId = 0;

    const updateActive = () => {
      rafId = 0;
      if (performance.now() < lockedUntilRef.current) return;

      if (scrollRoot.scrollTop < 48) {
        setActiveId(null);
        return;
      }

      const rootRect = scrollRoot.getBoundingClientRect();
      // Reading line ~72px below the top of `<main>`
      const thresholdY = rootRect.top + 72;

      let current: string | null = null;
      for (const item of items) {
        const el = document.getElementById(item.id);
        if (!el) continue;
        const top = el.getBoundingClientRect().top;
        if (top <= thresholdY) {
          current = item.id;
        } else {
          break;
        }
      }

      // If scrolled to the very bottom, activate the last visible section.
      const atBottom =
        scrollRoot.scrollTop + scrollRoot.clientHeight >=
        scrollRoot.scrollHeight - 16;
      if (atBottom) {
        for (let i = items.length - 1; i >= 0; i -= 1) {
          if (document.getElementById(items[i].id)) {
            current = items[i].id;
            break;
          }
        }
      }

      setActiveId(current);
    };

    const scheduleUpdate = () => {
      if (rafId !== 0) return;
      rafId = window.requestAnimationFrame(updateActive);
    };

    scheduleUpdate();
    scrollRoot.addEventListener("scroll", scheduleUpdate, { passive: true });
    window.addEventListener("resize", scheduleUpdate, { passive: true });

    return () => {
      if (rafId !== 0) window.cancelAnimationFrame(rafId);
      scrollRoot.removeEventListener("scroll", scheduleUpdate);
      window.removeEventListener("resize", scheduleUpdate);
    };
  }, [items]);

  // Two-key `G` chords: G then D -> Documents, G then P -> People, G then 0 -> Top
  useEffect(() => {
    if (items.length === 0 || typeof window === "undefined") return;

    const byKey = new Map<string, string>();
    for (const item of items) {
      if (item.shortcut) {
        byKey.set(item.shortcut.toLowerCase(), item.id);
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (isTypingTarget(event.target) || hasOpenModal()) return;

      const now = performance.now();
      const key = event.key.toLowerCase();

      if (now <= chordArmedUntilRef.current) {
        chordArmedUntilRef.current = 0;
        if (key === "0" || event.key === "ArrowUp") {
          event.preventDefault();
          handleJump("top");
          return;
        }
        const targetId = byKey.get(key);
        if (targetId) {
          event.preventDefault();
          handleJump(targetId);
        }
        return;
      }

      if (key === "g" && !event.shiftKey) {
        chordArmedUntilRef.current = now + 900;
      }
    };

    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [items, handleJump]);

  if (items.length === 0) return null;

  return (
    <nav
      aria-label={ariaLabel}
      className="flex min-w-0 max-w-full items-center overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      <div className="inline-flex items-center gap-0.5 rounded-full bg-carbon-blue/[0.045] p-0.5 ring-1 ring-carbon-blue/[0.05]">
        {items.map((item) => {
          const isActive = activeId === item.id;
          const showCount = typeof item.count === "number" && item.count > 0;
          const tooltip = item.shortcut
            ? `Jump to ${item.label} (G then ${item.shortcut.toUpperCase()})`
            : `Jump to ${item.label}`;

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleJump(item.id)}
              title={tooltip}
              aria-current={isActive ? "location" : undefined}
              className={`inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-medium leading-none transition-all duration-150 ${
                isActive
                  ? "bg-[var(--dashboard-card)] text-carbon-blue shadow-[0_1px_2px_rgba(31,28,36,0.08)] ring-1 ring-carbon-blue/10"
                  : "text-carbon-blue/60 hover:bg-carbon-blue/[0.045] hover:text-carbon-blue"
              }`}
            >
              {item.dot ? (
                <span
                  className="h-1.5 w-1.5 shrink-0 rounded-full bg-upcycle-orange"
                  aria-hidden
                />
              ) : null}
              <span>{item.label}</span>
              {showCount ? (
                <span
                  className={`tabular-nums text-[11px] font-normal ${
                    isActive ? "text-carbon-blue/65" : "text-carbon-blue/40"
                  }`}
                >
                  {item.count}
                </span>
              ) : null}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
