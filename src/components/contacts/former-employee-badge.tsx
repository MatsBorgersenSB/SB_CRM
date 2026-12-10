import { UserMinus } from "lucide-react";

type FormerEmployeeBadgeProps = {
  variant?: "hero" | "compact";
  companyName?: string;
  className?: string;
};

/**
 * Visible employment-status indicator when a CRM user marks a contact as "Former Employee".
 */
export function FormerEmployeeBadge({
  variant = "hero",
  companyName,
  className = "",
}: FormerEmployeeBadgeProps) {
  const title = companyName
    ? `Former employee — no longer at ${companyName}`
    : "Former employee";

  if (variant === "compact") {
    return (
      <span
        role="status"
        title={title}
        className={`inline-flex shrink-0 items-center gap-1 border border-amber-500/40 bg-amber-500/[0.10] px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-amber-900 dark:border-amber-400/40 dark:bg-amber-400/15 dark:text-amber-200 ${className}`.trim()}
      >
        <UserMinus className="size-3 shrink-0" strokeWidth={2} aria-hidden />
        Former Employee
      </span>
    );
  }

  return (
    <div
      role="status"
      aria-label={title}
      title={title}
      className={`inline-flex shrink-0 items-center gap-2.5 border border-amber-500/45 bg-amber-500/[0.10] px-3.5 py-2 text-amber-900 dark:border-amber-400/40 dark:bg-amber-400/15 dark:text-amber-200 ${className}`.trim()}
    >
      <UserMinus className="size-4 shrink-0" strokeWidth={2} aria-hidden />
      <div className="leading-tight">
        <span className="block text-[12px] font-semibold uppercase tracking-wider">
          Former Employee
        </span>
        {companyName ? (
          <span className="mt-0.5 block text-[11px] font-normal text-amber-900/75 dark:text-amber-200/80">
            No longer at {companyName}
          </span>
        ) : null}
      </div>
    </div>
  );
}
