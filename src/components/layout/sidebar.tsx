"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Building2,
  CalendarDays,
  ChevronRight,
  BookOpen,
  FileText,
  Camera,
  FolderKanban,
  Handshake,
  LayoutDashboard,
  Mail,
  Search,
  Settings,
  Sparkles,
  TrendingUp,
  Users,
} from "lucide-react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { QuickActions } from "@/components/layout/quick-actions";
import { SidebarFlyout } from "@/components/layout/sidebar-flyout";
import { getSidebarFlyoutConfig } from "@/components/layout/sidebar-nav-sections";
import { M365MailSyncHeaderButton } from "@/components/m365/m365-mail-sync-header-button";
import { useAuth } from "@/context/auth-context";
import { useUniversalSearch } from "@/context/universal-search-context";
import { cn } from "@/lib/cn";
import { canAccessRoute } from "@/lib/permissions";

type NavItem = {
  label: string;
  href: string;
  icon: typeof LayoutDashboard;
  match?: (pathname: string) => boolean;
  section?: "home" | "work" | "admin";
};

/** Primary destinations — intelligence engines feed Today, they are not peer products. */
const navItems: NavItem[] = [
  {
    label: "Today",
    href: "/",
    icon: LayoutDashboard,
    match: (p) => p === "/" || p.startsWith("/attention") || p.startsWith("/prospecting"),
    section: "home",
  },
  {
    label: "Team",
    href: "/team",
    icon: Handshake,
    match: (p) => p.startsWith("/team"),
    section: "home",
  },
  {
    label: "Mail",
    href: "/mail",
    icon: Mail,
    match: (p) => p.startsWith("/mail"),
    section: "work",
  },
  {
    label: "Companies",
    href: "/companies",
    icon: Building2,
    match: (p) => p.startsWith("/companies"),
    section: "work",
  },
  {
    label: "People",
    href: "/contacts",
    icon: Users,
    match: (p) => p.startsWith("/contacts"),
    section: "work",
  },
  {
    label: "Scan",
    href: "/crm/intake",
    icon: Camera,
    match: (p) => p.startsWith("/crm/intake") || p === "/scan",
    section: "work",
  },
  {
    label: "Opportunities",
    href: "/opportunities",
    icon: TrendingUp,
    match: (p) => p.startsWith("/opportunities") || p.startsWith("/deals"),
    section: "work",
  },
  {
    label: "Activities",
    href: "/activities",
    icon: CalendarDays,
    match: (p) => p.startsWith("/activities") || p.startsWith("/calendar"),
    section: "work",
  },
  {
    label: "Projects",
    href: "/projects",
    icon: FolderKanban,
    match: (p) => p.startsWith("/projects"),
    section: "work",
  },
  {
    label: "Documents",
    href: "/documents",
    icon: FileText,
    match: (p) =>
      p === "/documents" ||
      p.startsWith("/documents/") ||
      p.startsWith("/document-sets") ||
      p.startsWith("/smartdocs"),
    section: "work",
  },
  {
    label: "Knowledge",
    href: "/knowledge",
    icon: BookOpen,
    match: (p) => p.startsWith("/knowledge"),
    section: "work",
  },
  {
    label: "Admin",
    href: "/administration",
    icon: Settings,
    match: (p) => p.startsWith("/administration"),
    section: "admin",
  },
];

const subscribeNever = () => () => {};

export function Sidebar() {
  const pathname = usePathname();
  const { user } = useAuth();
  const { openSearch } = useUniversalSearch();
  // Detected after mount so server and first client render agree (no hydration mismatch).
  const isMac = useSyncExternalStore(
    subscribeNever,
    () => {
      const platform =
        (navigator as { userAgentData?: { platform?: string } }).userAgentData?.platform ||
        navigator.platform ||
        navigator.userAgent ||
        "";
      return /mac|iphone|ipad|ipod/i.test(platform);
    },
    () => false,
  );

  const visibleItems = navItems.filter((item) => canAccessRoute(user.role, item.href));

  const asideRef = useRef<HTMLElement>(null);
  const itemRefs = useRef<Record<string, HTMLAnchorElement | null>>({});
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const [flyout, setFlyout] = useState<{
    label: string;
    anchorTop: number;
    anchorLeft: number;
    focusFirst: boolean;
  } | null>(null);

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

  useEffect(() => {
    return () => clearTimers();
  }, [clearTimers]);

  const closeFlyoutNow = useCallback(() => {
    clearTimers();
    setFlyout(null);
  }, [clearTimers]);

  const scheduleClose = useCallback(
    (delay = 220) => {
      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
        openTimerRef.current = null;
      }
      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
      }
      closeTimerRef.current = window.setTimeout(() => {
        setFlyout(null);
        closeTimerRef.current = null;
      }, delay);
    },
    [],
  );

  const openFlyoutFor = useCallback(
    (label: string, el: HTMLElement | null, options?: { immediate?: boolean; focusFirst?: boolean }) => {
      const config = getSidebarFlyoutConfig(label, user.role);
      if (!config || !el) {
        scheduleClose(120);
        return;
      }

      if (closeTimerRef.current !== null) {
        window.clearTimeout(closeTimerRef.current);
        closeTimerRef.current = null;
      }

      const rect = el.getBoundingClientRect();
      const asideRect = asideRef.current?.getBoundingClientRect();
      const nextState = {
        label,
        anchorTop: rect.top,
        anchorLeft: asideRect ? asideRect.right : rect.right,
        focusFirst: Boolean(options?.focusFirst),
      };

      // Instant glide if already open or triggered by keyboard; 150ms intent delay from rest.
      if (options?.immediate || flyout !== null) {
        if (openTimerRef.current !== null) {
          window.clearTimeout(openTimerRef.current);
          openTimerRef.current = null;
        }
        setFlyout(nextState);
        return;
      }

      if (openTimerRef.current !== null) {
        window.clearTimeout(openTimerRef.current);
      }
      openTimerRef.current = window.setTimeout(() => {
        setFlyout(nextState);
        openTimerRef.current = null;
      }, 150);
    },
    [user.role, flyout, scheduleClose],
  );

  const handleCloseToRail = useCallback(() => {
    const label = flyout?.label;
    closeFlyoutNow();
    if (label) {
      itemRefs.current[label]?.focus();
    }
  }, [flyout?.label, closeFlyoutNow]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLElement>) => {
      if (event.key === "ArrowRight") {
        const activeLink = document.activeElement as HTMLAnchorElement | null;
        const label = activeLink?.dataset.navLabel;
        if (label && getSidebarFlyoutConfig(label, user.role)) {
          event.preventDefault();
          openFlyoutFor(label, activeLink, { immediate: true, focusFirst: true });
        }
        return;
      }

      if (event.key === "Escape" && flyout) {
        event.preventDefault();
        closeFlyoutNow();
        return;
      }

      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;

      const links = Array.from(
        event.currentTarget.querySelectorAll<HTMLAnchorElement>("a[data-nav-link]"),
      );
      const activeIndex = links.findIndex((link) => link === document.activeElement);
      if (activeIndex === -1) return;

      event.preventDefault();
      const nextIndex =
        event.key === "ArrowDown"
          ? Math.min(links.length - 1, activeIndex + 1)
          : Math.max(0, activeIndex - 1);

      links[nextIndex]?.focus();
    },
    [user.role, flyout, openFlyoutFor, closeFlyoutNow],
  );

  const activeFlyoutConfig = flyout
    ? getSidebarFlyoutConfig(flyout.label, user.role)
    : null;
  const currentFullUrl =
    typeof window !== "undefined"
      ? `${pathname}${window.location.search}${window.location.hash}`
      : pathname;

  return (
    <aside
      ref={asideRef}
      className="flex w-52 shrink-0 flex-col border-r border-border/60 bg-card text-foreground"
    >
      <div className="border-b border-border/60 px-4 py-4">
        <p className="text-sm font-semibold tracking-tight text-foreground">SmartCRM</p>
      </div>

      <div className="flex flex-col gap-1.5 border-b border-border/60 px-1.5 py-3 md:px-3">
        <button
          type="button"
          onClick={() => openSearch({ mode: "search" })}
          aria-label="Search"
          title="Search"
          className={cn(
            "flex w-full items-center justify-start gap-2 rounded-md border border-border/60 bg-muted/50 px-2.5 py-2",
            "text-left text-xs text-muted-foreground transition-colors",
            "hover:border-border hover:bg-accent/80 hover:text-foreground",
          )}
        >
          <Search className="size-3.5 shrink-0" strokeWidth={2} />
          <span className="flex-1">Search…</span>
          <kbd className="font-mono text-[10px] text-muted-foreground/70">
            {isMac ? "⌘K" : "Ctrl+K"}
          </kbd>
        </button>
        <button
          type="button"
          onClick={() => openSearch({ mode: "ask" })}
          aria-label="Ask SmartAssist"
          title="Ask SmartAssist"
          className={cn(
            "flex w-full items-center justify-start gap-2 rounded-md border border-upcycle-orange/30 bg-upcycle-orange/[0.06] px-2.5 py-2",
            "text-left text-xs font-medium text-upcycle-orange transition-colors",
            "hover:bg-upcycle-orange/[0.12]",
          )}
        >
          <Sparkles className="size-3.5 shrink-0" strokeWidth={2} />
          <span className="flex-1">Ask SmartAssist</span>
        </button>
        <QuickActions showMail={canAccessRoute(user.role, "/mail")} />
      </div>

      <nav
        aria-label="Main"
        className="flex-1 overflow-y-auto px-2 py-3"
        onKeyDown={handleKeyDown}
        onMouseLeave={() => scheduleClose(220)}
      >
        <ul className="flex flex-col gap-0.5">
          {visibleItems.map(({ label, icon: Icon, href, match, section }, index) => {
            const active = match ? match(pathname) : pathname === href;
            const prevSection = index > 0 ? visibleItems[index - 1]?.section : null;
            const showDivider = section === "admin" && prevSection === "work";
            const hasFlyout = Boolean(getSidebarFlyoutConfig(label, user.role));
            const isFlyoutOpen = flyout?.label === label;

            return (
              <li
                key={label}
                onMouseEnter={(event) => openFlyoutFor(label, event.currentTarget)}
              >
                {showDivider ? (
                  <div className="mx-2.5 my-2 border-t border-border/60" aria-hidden />
                ) : null}
                <Link
                  ref={(node) => {
                    itemRefs.current[label] = node;
                  }}
                  href={href}
                  data-nav-link
                  data-nav-label={label}
                  title={hasFlyout ? undefined : label}
                  aria-current={active ? "page" : undefined}
                  aria-haspopup={hasFlyout ? "true" : undefined}
                  aria-expanded={hasFlyout ? isFlyoutOpen : undefined}
                  onClick={closeFlyoutNow}
                  className={cn(
                    "group flex w-full items-center justify-start gap-2.5 border-l-2 px-2.5 py-2 text-left text-xs tracking-tight transition-colors",
                    active
                      ? "border-upcycle-orange bg-accent/80 font-medium text-upcycle-orange"
                      : isFlyoutOpen
                        ? "border-transparent bg-muted/80 text-foreground"
                        : "border-transparent text-muted-foreground hover:bg-muted/80 hover:text-foreground",
                  )}
                >
                  <Icon
                    className={cn("size-4 shrink-0", active ? "text-primary" : "")}
                    strokeWidth={1.75}
                  />
                  <span className="flex-1">{label}</span>
                  {hasFlyout ? (
                    <ChevronRight
                      className={cn(
                        "size-3 shrink-0 transition-opacity duration-150",
                        isFlyoutOpen
                          ? "opacity-65"
                          : "opacity-0 group-hover:opacity-45",
                      )}
                      strokeWidth={2}
                      aria-hidden
                    />
                  ) : null}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <SidebarFlyout
        config={activeFlyoutConfig}
        anchorTop={flyout?.anchorTop ?? 0}
        anchorLeft={flyout?.anchorLeft ?? 208}
        currentFullUrl={currentFullUrl}
        focusFirstOnOpen={Boolean(flyout?.focusFirst)}
        onMouseEnter={clearTimers}
        onMouseLeave={() => scheduleClose(220)}
        onNavigate={closeFlyoutNow}
        onCloseToRail={handleCloseToRail}
      />

      <div className="hidden border-t border-border/60 px-3 py-3 md:block">
        <M365MailSyncHeaderButton compact />
      </div>
    </aside>
  );
}
