"use client";

import Link from "next/link";
import { ArrowRight, Clock, FileText } from "lucide-react";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { SidebarFlyoutConfig } from "@/components/layout/sidebar-nav-sections";
import { useRecentWorkspaceVisits } from "@/lib/recent-workspace-visits";
import { jumpToWorkspaceSection } from "@/lib/workspace-section-jump";
import { cn } from "@/lib/cn";

type SidebarFlyoutProps = {
  config: SidebarFlyoutConfig | null;
  anchorTop: number;
  anchorLeft: number;
  currentFullUrl: string;
  focusFirstOnOpen: boolean;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onNavigate: () => void;
  onCloseToRail: () => void;
};

/**
 * Persistent frosted-glass hover sheet anchored flush to the left sidebar.
 * Glides vertically between hovered rail items without unmounting or flickering.
 */
export function SidebarFlyout({
  config,
  anchorTop,
  anchorLeft,
  currentFullUrl,
  focusFirstOnOpen,
  onMouseEnter,
  onMouseLeave,
  onNavigate,
  onCloseToRail,
}: SidebarFlyoutProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const recents = useRecentWorkspaceVisits(config?.recentKind, 3);
  const initialTop = Math.max(12, anchorTop - 10);

  useLayoutEffect(() => {
    const el = panelRef.current;
    if (!config || !el || typeof window === "undefined") return;
    const margin = 12;
    const panelHeight = el.offsetHeight;
    const maxTop = Math.max(margin, window.innerHeight - panelHeight - margin);
    const desired = Math.max(margin, anchorTop - 10);
    el.style.top = `${Math.min(desired, maxTop)}px`;
  }, [config, anchorTop, recents.length]);

  useEffect(() => {
    if (!config || !focusFirstOnOpen) return;
    const firstLink = panelRef.current?.querySelector<HTMLAnchorElement>("a[data-flyout-link]");
    firstLink?.focus();
  }, [config, focusFirstOnOpen]);

  if (!config) return null;

  const hasDescriptions = config.sections.some((item) => Boolean(item.hint));
  const useTwoColumns = !hasDescriptions && config.sections.length >= 5;

  const handleLinkClick = (href: string) => {
    onNavigate();
    const [pathPart, hashPart] = href.split("#");
    if (
      hashPart &&
      typeof window !== "undefined" &&
      (pathPart === "" || pathPart === window.location.pathname)
    ) {
      jumpToWorkspaceSection(hashPart);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" || event.key === "ArrowLeft") {
      event.preventDefault();
      onCloseToRail();
      return;
    }

    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const links = Array.from(
      event.currentTarget.querySelectorAll<HTMLAnchorElement>("a[data-flyout-link]"),
    );
    if (links.length === 0) return;

    const index = links.findIndex((link) => link === document.activeElement);
    event.preventDefault();
    if (index === -1) {
      links[0]?.focus();
      return;
    }
    const nextIndex =
      event.key === "ArrowDown"
        ? (index + 1) % links.length
        : (index - 1 + links.length) % links.length;
    links[nextIndex]?.focus();
  };

  return (
    <div
      ref={panelRef}
      role="region"
      aria-label={`${config.title} sections`}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onKeyDown={handleKeyDown}
      style={{
        top: initialTop,
        left: anchorLeft + 6,
      }}
      className={cn(
        "fixed z-50 w-[308px] rounded-xl border border-carbon-blue/12 bg-[var(--dashboard-card)]/96 p-2 text-foreground backdrop-blur-xl",
        "shadow-[0_18px_44px_-12px_rgba(31,28,36,0.20),0_4px_12px_-4px_rgba(31,28,36,0.08)]",
        "transition-[top] duration-150 ease-out",
      )}
    >
      {/* Invisible bridge across the 6px gap so moving horizontally from the rail never drops hover */}
      <div
        aria-hidden
        className="absolute -left-3 bottom-0 top-0 w-3"
        onMouseEnter={onMouseEnter}
      />

      <div className="flex items-center justify-between gap-2 px-2.5 pb-1.5 pt-1">
        <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/45">
          {config.title}
        </span>
        <Link
          href={config.rootHref}
          onClick={onNavigate}
          className="inline-flex items-center gap-1 text-[11px] font-medium text-carbon-blue/55 transition-colors hover:text-upcycle-orange"
        >
          <span>{config.rootActionLabel ?? "Open"}</span>
          <ArrowRight className="size-3" strokeWidth={2} />
        </Link>
      </div>

      <div
        className={cn(
          "grid gap-0.5",
          useTwoColumns ? "grid-cols-2" : "grid-cols-1",
        )}
      >
        {config.sections.map((section) => {
          const isCurrent = currentFullUrl === section.href;
          return (
            <Link
              key={section.href}
              href={section.href}
              data-flyout-link
              onClick={() => handleLinkClick(section.href)}
              className={cn(
                "group flex flex-col justify-center rounded-lg px-2.5 py-1.5 text-left transition-colors",
                isCurrent
                  ? "bg-upcycle-orange/[0.08] text-upcycle-orange"
                  : "text-carbon-blue/80 hover:bg-carbon-blue/[0.05] hover:text-carbon-blue",
              )}
            >
              <span className="text-[12.5px] font-medium leading-snug">
                {section.label}
              </span>
              {section.hint ? (
                <span className="mt-0.5 text-[11px] leading-tight text-carbon-blue/45 group-hover:text-carbon-blue/60">
                  {section.hint}
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>

      {recents.length > 0 ? (
        <div className="mt-2 border-t border-carbon-blue/8 pt-2">
          <div className="flex items-center gap-1.5 px-2.5 pb-1 text-[10px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/45">
            <Clock className="size-2.5" strokeWidth={2} />
            <span>{config.recentLabel ?? "Recent"}</span>
          </div>
          <div className="flex flex-col gap-0.5">
            {recents.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-1.5 rounded-lg px-1 py-0.5 transition-colors hover:bg-carbon-blue/[0.045]"
              >
                <Link
                  href={item.href}
                  data-flyout-link
                  onClick={onNavigate}
                  className="min-w-0 flex-1 px-1.5 py-1 text-left"
                >
                  <p className="truncate text-[12px] font-medium text-carbon-blue/85 hover:text-carbon-blue">
                    {item.label}
                  </p>
                  {item.subtitle ? (
                    <p className="truncate text-[10.5px] text-carbon-blue/45">
                      {item.subtitle}
                    </p>
                  ) : null}
                </Link>
                {item.secondaryHref && item.secondaryLabel ? (
                  <Link
                    href={item.secondaryHref}
                    data-flyout-link
                    onClick={() => handleLinkClick(item.secondaryHref!)}
                    title={`Jump straight to ${item.label} ${item.secondaryLabel}`}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-carbon-blue/55 transition-colors hover:bg-upcycle-orange/[0.1] hover:text-upcycle-orange"
                  >
                    <FileText className="size-3" strokeWidth={1.75} />
                    <span>{item.secondaryLabel}</span>
                  </Link>
                ) : null}
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
