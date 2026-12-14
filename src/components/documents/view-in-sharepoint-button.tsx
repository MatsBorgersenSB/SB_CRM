"use client";

import { useCallback, useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { AUTH_ROLE_HEADER } from "@/lib/api-auth";
import { useAuth } from "@/context/auth-context";

type SharePointFolderPayload = {
  sharepointFolderUrl?: string | null;
  error?: string;
  detail?: string;
  code?: string;
  connectUrl?: string;
};

class SharePointOpenError extends Error {
  readonly code?: string;
  readonly connectUrl?: string;

  constructor(message: string, options?: { code?: string; connectUrl?: string }) {
    super(message);
    this.name = "SharePointOpenError";
    this.code = options?.code;
    this.connectUrl = options?.connectUrl;
  }
}

async function readFolderUrl(response: Response): Promise<string> {
  const body = (await response.json().catch(() => ({}))) as SharePointFolderPayload;
  if (!response.ok) {
    throw new SharePointOpenError(
      body.detail || body.error || `SharePoint failed (${response.status})`,
      {
        code: body.code,
        connectUrl: body.connectUrl,
      },
    );
  }
  const url = body.sharepointFolderUrl?.trim() || "";
  if (!url) {
    throw new SharePointOpenError("SharePoint folder was created but no URL was returned");
  }
  return url;
}

function m365ReconnectHref(connectUrl: string): string {
  const returnTo =
    typeof window !== "undefined"
      ? `${window.location.pathname}${window.location.search}${window.location.hash}`
      : "/";
  const separator = connectUrl.includes("?") ? "&" : "?";
  return `${connectUrl}${separator}returnTo=${encodeURIComponent(returnTo)}`;
}

/**
 * Opens the SharePoint file when a URL is known; otherwise ensures the
 * company Documents folder and opens that.
 */
export function ViewInSharePointButton({
  fileUrl,
  folderUrl: folderUrlProp,
  companyId,
  dealId,
  projectId,
  dealName,
  companyName,
  className = "",
}: {
  fileUrl?: string | null;
  folderUrl?: string | null;
  companyId?: string | null;
  dealId?: string | null;
  projectId?: string | null;
  dealName?: string | null;
  companyName?: string | null;
  className?: string;
}) {
  const { user } = useAuth();
  const [folderUrl, setFolderUrl] = useState<string | null>(folderUrlProp?.trim() || null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [connectUrl, setConnectUrl] = useState<string | null>(null);

  const knownFileUrl = fileUrl?.trim() || "";
  const knownFolderUrl = folderUrl?.trim() || folderUrlProp?.trim() || "";
  const href = knownFileUrl || knownFolderUrl;
  const canEnsureProject = Boolean(projectId?.trim());
  const canEnsureCompany = Boolean(companyId?.trim());
  const canEnsureDeal = Boolean(dealId?.trim());

  const ensureFolder = useCallback(async (): Promise<string> => {
    const headers: HeadersInit = {
      [AUTH_ROLE_HEADER]: user.role,
      "Content-Type": "application/json",
    };

    if (canEnsureProject && projectId) {
      // GET resolves or provisions the project folder for any signed-in actor.
      const response = await fetch(
        `/api/projects/${encodeURIComponent(projectId)}/sharepoint`,
        { method: "GET", credentials: "include", headers },
      );
      return readFolderUrl(response);
    }

    if (canEnsureCompany && companyId) {
      // GET resolves or provisions /Companies/{Name}/Documents.
      const response = await fetch(
        `/api/companies/${encodeURIComponent(companyId)}/sharepoint`,
        { method: "GET", credentials: "include", headers },
      );
      return readFolderUrl(response);
    }

    if (canEnsureDeal && dealId) {
      const response = await fetch("/api/opportunities/sharepoint", {
        method: "POST",
        credentials: "include",
        headers,
        body: JSON.stringify({
          dealId,
          companyName,
          opportunityTitle: dealName,
        }),
      });
      return readFolderUrl(response);
    }

    throw new SharePointOpenError("No project, company or opportunity to open in SharePoint");
  }, [
    canEnsureCompany,
    canEnsureDeal,
    canEnsureProject,
    companyId,
    companyName,
    dealId,
    dealName,
    projectId,
    user.role,
  ]);

  useEffect(() => {
    const lookupId = canEnsureProject ? projectId : canEnsureCompany ? companyId : null;
    const lookupPath = canEnsureProject
      ? `/api/projects/${encodeURIComponent(projectId!)}/sharepoint`
      : canEnsureCompany && companyId
        ? `/api/companies/${encodeURIComponent(companyId)}/sharepoint`
        : null;
    if (knownFileUrl || folderUrlProp?.trim() || !lookupPath || !lookupId) return;

    let cancelled = false;

    void Promise.resolve()
      .then(() => {
        if (cancelled) return;
        setLoading(true);
        setError(null);
        setConnectUrl(null);
        return fetch(lookupPath, { credentials: "include" });
      })
      .then((response) => {
        if (!response || cancelled) return null;
        return readFolderUrl(response);
      })
      .then((url) => {
        if (!cancelled && url) setFolderUrl(url);
      })
      .catch((lookupError) => {
        if (cancelled) return;
        if (lookupError instanceof SharePointOpenError && lookupError.connectUrl) {
          setConnectUrl(lookupError.connectUrl);
          setError(lookupError.message);
        }
        /* Lookup failed — the button still offers an on-demand open. */
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [canEnsureCompany, canEnsureProject, companyId, folderUrlProp, knownFileUrl, projectId]);

  const handleEnsureAndOpen = async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setConnectUrl(null);
    try {
      const url = await ensureFolder();
      setFolderUrl(url);
      window.open(url, "_blank", "noopener,noreferrer");
    } catch (openError) {
      if (openError instanceof SharePointOpenError) {
        setError(openError.message);
        setConnectUrl(openError.connectUrl ?? null);
      } else {
        setError(openError instanceof Error ? openError.message : "Could not open SharePoint");
      }
    } finally {
      setBusy(false);
    }
  };

  const linkClass = `inline-flex items-center gap-1.5 border border-[#0284c7]/30 bg-[#0284c7]/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#38bdf8] transition-colors hover:bg-[#0284c7]/20 ${className}`;

  if (href) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={linkClass}>
        <ExternalLink className="size-3 shrink-0" aria-hidden />
        View in SharePoint
      </a>
    );
  }

  if (loading) {
    return (
      <span
        className={`inline-flex items-center border border-[#0284c7]/20 bg-[#0284c7]/5 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-[#38bdf8]/70 ${className}`}
      >
        SharePoint: Checking…
      </span>
    );
  }

  if (!canEnsureProject && !canEnsureCompany && !canEnsureDeal) {
    return null;
  }

  return (
    <span className={`inline-flex max-w-full flex-col items-start gap-1 ${className}`}>
      <button
        type="button"
        disabled={busy}
        onClick={() => void handleEnsureAndOpen()}
        className="inline-flex items-center gap-1.5 border border-upcycle-orange/30 bg-upcycle-orange/10 px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wider text-upcycle-orange transition-colors hover:bg-upcycle-orange/15 disabled:cursor-not-allowed disabled:opacity-50"
      >
        <ExternalLink className="size-3 shrink-0" aria-hidden />
        {busy ? "Opening…" : "View in SharePoint"}
      </button>
      {error ? (
        <span className="max-w-[320px] text-[11px] leading-snug text-thermal-red" role="alert">
          <span>{error}</span>
          {connectUrl ? (
            <>
              {" "}
              <a
                href={m365ReconnectHref(connectUrl)}
                className="font-semibold text-upcycle-orange underline underline-offset-2 hover:opacity-80"
              >
                Reconnect Microsoft 365 →
              </a>
            </>
          ) : null}
        </span>
      ) : null}
    </span>
  );
}
