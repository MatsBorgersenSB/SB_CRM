"use client";

import { useEffect, useRef } from "react";

type DestructiveConfirmPanelProps = {
  title: string;
  message: string;
  confirmLabel: string;
  onConfirm: () => void;
  onCancel: () => void;
  loading?: boolean;
  busyLabel?: string;
  tone?: "danger" | "neutral";
  asDialog?: boolean;
  abortLabel?: string;
  comment?: string;
  onCommentChange?: (value: string) => void;
  commentMinLength?: number;
  commentPlaceholder?: string;
  error?: string | null;
};

export function DestructiveConfirmPanel({
  title,
  message,
  confirmLabel,
  onConfirm,
  onCancel,
  loading = false,
  busyLabel = "Deleting…",
  tone = "danger",
  asDialog = false,
  abortLabel = "Cancel",
  comment,
  onCommentChange,
  commentMinLength = 0,
  commentPlaceholder,
  error,
}: DestructiveConfirmPanelProps) {
  const commentReady =
    !onCommentChange || (comment ?? "").trim().length >= commentMinLength;
  const dialogRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!asDialog) return;
    const root = dialogRef.current;
    if (!root) return;
    const previously = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const focusable = () =>
      Array.from(root.querySelectorAll<HTMLElement>("button, [href], input, select, textarea")).filter(
        (el) => !el.hasAttribute("disabled"),
      );
    focusable()[0]?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !loading) {
        event.preventDefault();
        onCancel();
        return;
      }
      if (event.key !== "Tab") return;
      const nodes = focusable();
      if (nodes.length === 0) return;
      const first = nodes[0]!;
      const last = nodes[nodes.length - 1]!;
      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      previously?.focus();
    };
  }, [asDialog, loading, onCancel]);
  const plate =
    tone === "neutral"
      ? "border border-carbon-blue/15 bg-white p-3"
      : "border border-thermal-red/25 bg-thermal-red/[0.04] p-3";
  const confirmClass =
    tone === "neutral"
      ? "border border-carbon-blue/20 bg-white px-3 py-1.5 text-[13px] font-semibold text-carbon-blue disabled:opacity-50"
      : "border border-thermal-red/40 bg-thermal-red px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-white disabled:opacity-50";
  const plateBody = (
    <div ref={asDialog ? dialogRef : undefined} role={asDialog ? "dialog" : undefined} aria-modal={asDialog ? true : undefined} aria-labelledby={asDialog ? "set-aside-title" : undefined} className={plate}>
      <p id={asDialog ? "set-aside-title" : undefined} className="text-xs font-semibold text-carbon-blue">{title}</p>
      <p className="mt-1 text-[12px] text-carbon-blue/60">{message}</p>
      {onCommentChange ? (
        <label className="mt-3 block">
          <span className="text-[10px] font-semibold uppercase tracking-[0.12em] text-carbon-blue/60">
            Reason (required)
          </span>
          <textarea
            value={comment ?? ""}
            onChange={(event) => onCommentChange(event.target.value)}
            rows={2}
            disabled={loading}
            placeholder={commentPlaceholder}
            className="mt-1.5 w-full resize-none border border-carbon-blue/12 bg-white px-2.5 py-2 text-[13px] text-carbon-blue placeholder:text-carbon-blue/50 focus:border-upcycle-orange/50 focus:outline-none disabled:opacity-60"
          />
          {commentMinLength > 0 ? (
            <span className="mt-1 block text-[10px] text-carbon-blue/60">
              At least {commentMinLength} characters
              {(comment ?? "").trim().length > 0
                ? ` · ${(comment ?? "").trim().length}`
                : ""}
            </span>
          ) : null}
        </label>
      ) : null}
      {error ? <p className="mt-2 text-[12px] text-thermal-red">{error}</p> : null}
      <div className="mt-3 flex gap-2">
        <button
          type="button"
          disabled={loading || !commentReady}
          onClick={() => void onConfirm()}
          className={confirmClass}
        >
          {loading ? busyLabel : confirmLabel}
        </button>
        <button
          type="button"
          disabled={loading}
          onClick={onCancel}
          className="border border-carbon-blue/15 px-3 py-1.5 text-[13px] font-semibold text-carbon-blue/70"
        >
          {abortLabel}
        </button>
      </div>
    </div>
  );
  if (!asDialog) return plateBody;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-carbon-blue/40 p-4">
      <div className="w-full max-w-sm">{plateBody}</div>
    </div>
  );
}
