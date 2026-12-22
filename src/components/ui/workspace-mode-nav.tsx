"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  WORKSPACE_MODE_NAV,
  workspaceModeNavButtonClass,
} from "@/lib/workspace-mode-nav";
import { cn } from "@/lib/cn";

export type WorkspaceModeNavChild = {
  id: string;
  label: string;
  count?: number;
};

export type WorkspaceModeNavItem = {
  id: string;
  label: string;
  count?: number;
  /** Hover flyout — same fast-jump pattern as the sidebar. */
  children?: WorkspaceModeNavChild[];
};

const OPEN_DELAY_MS = 150;
const CLOSE_DELAY_MS = 220;

export function WorkspaceModeNav({
  items,
  active,
  onChange,
  onChildSelect,
  ariaLabel,
}: {
  items: WorkspaceModeNavItem[];
  active: string;
  onChange: (id: string) => void;
  /** When a hover submenu item is chosen (section jump). */
  onChildSelect?: (parentId: string, childId: string) => void;
  ariaLabel?: string;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const rootRef = useRef<HTMLElement>(null);

  const clearTimers = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  }, []);

  useEffect(() => () => clearTimers(), [clearTimers]);

  const scheduleClose = useCallback(() => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      setOpenId(null);
      closeTimerRef.current = null;
    }, CLOSE_DELAY_MS);
  }, []);

  const openFor = useCallback(
    (id: string, hasChildren: boolean) => {
      if (!hasChildren) {
        scheduleClose();
        return;
      }
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }
      if (openId !== null) {
        if (openTimerRef.current !== null) {
          window.clearTimeout(openTimerRef.current);
          openTimerRef.current = null;
        }
        setOpenId(id);
        return;
      }
      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
      }
      openTimerRef.current = window.setTimeout(() => {
        setOpenId(id);
        openTimerRef.current = null;
      }, OPEN_DELAY_MS);
    },
    [openId, scheduleClose],
  );

  useEffect(() => {
    if (!openId) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        clearTimers();
        setOpenId(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openId, clearTimers]);

  return (
    <nav
      ref={rootRef}
      aria-label={ariaLabel}
      className={cn(WORKSPACE_MODE_NAV, "relative")}
      onMouseLeave={scheduleClose}
    >
      {items.map((item) => {
        const selected = item.id === active;
        const hasChildren = Boolean(item.children && item.children.length > 0);
        const isOpen = openId === item.id;
        const label =
          item.count !== undefined && item.count > 0
            ? `${item.label} (${item.count})`
            : item.label;

        return (
          <div
            key={item.id}
            className="relative shrink-0"
            onMouseEnter={() => openFor(item.id, hasChildren)}
          >
            <button
              type="button"
              onClick={() => {
                clearTimers();
                setOpenId(null);
                onChange(item.id);
              }}
              className={workspaceModeNavButtonClass(selected)}
              aria-current={selected ? "page" : undefined}
              aria-haspopup={hasChildren ? "menu" : undefined}
              aria-expanded={hasChildren ? isOpen : undefined}
            >
              {label}
            </button>

            {hasChildren && isOpen ? (
              <div
                role="menu"
                aria-label={`${item.label} sections`}
                className={cn(
                  "absolute left-0 top-full z-40 mt-1 min-w-[11rem]",
                  "rounded-lg border border-carbon-blue/12 bg-[var(--dashboard-card)]/96 p-1 shadow-lg backdrop-blur-xl",
                )}
                onMouseEnter={clearTimers}
              >
                {/* Bridge so the pointer can travel from the tab into the menu */}
                <div aria-hidden className="absolute inset-x-0 -top-1.5 h-1.5" />
                {item.children!.map((child) => {
                  const childLabel =
                    child.count !== undefined && child.count > 0
                      ? `${child.label} (${child.count})`
                      : child.label;
                  return (
                    <button
                      key={child.id}
                      type="button"
                      role="menuitem"
                      className="flex w-full items-center rounded-md px-2.5 py-1.5 text-left text-[12px] font-medium text-carbon-blue/80 transition-colors hover:bg-carbon-blue/[0.05] hover:text-carbon-blue"
                      onClick={() => {
                        clearTimers();
                        setOpenId(null);
                        onChange(item.id);
                        onChildSelect?.(item.id, child.id);
                      }}
                    >
                      {childLabel}
                    </button>
                  );
                })}
              </div>
            ) : null}
          </div>
        );
      })}
    </nav>
  );
}
