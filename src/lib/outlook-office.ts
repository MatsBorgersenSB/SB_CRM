/**
 * Safe Office.js readiness for Outlook task panes and Dialog SSO.
 * Never touch Office.context until onReady resolves — accessing context early
 * throws: "Office.js has not fully loaded".
 */

const OFFICE_SCRIPT = "https://appsforoffice.microsoft.com/lib/1/hosted/office.js";
const READY_TIMEOUT_MS = 20_000;
const LEGACY_OUTLOOK_SESSION_STORAGE_KEY = "smartcrm.outlook.session-token";

function getOffice(): typeof Office | undefined {
  return typeof Office !== "undefined" ? Office : undefined;
}

function loadOfficeScript(): Promise<void> {
  if (getOffice()?.onReady) return Promise.resolve();
  if (typeof document === "undefined") return Promise.resolve();

  const existing = document.querySelector<HTMLScriptElement>(
    `script[src="${OFFICE_SCRIPT}"]`,
  );
  if (existing) {
    return new Promise((resolve, reject) => {
      if (getOffice()?.onReady) {
        resolve();
        return;
      }
      existing.addEventListener("load", () => resolve(), { once: true });
      existing.addEventListener(
        "error",
        () => reject(new Error("Failed to load Office.js")),
        { once: true },
      );
    });
  }

  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = OFFICE_SCRIPT;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Failed to load Office.js"));
    document.head.appendChild(script);
  });
}

/**
 * Resolves when Office.js is ready for Dialog / Mailbox APIs.
 * Returns null when not hosted in Office (browser preview / timeout).
 * Pass a shorter `timeoutMs` for Sign In so dialog fallback is fast.
 */
export async function whenOfficeReady(
  timeoutMs: number = READY_TIMEOUT_MS,
): Promise<NonNullable<typeof Office> | null> {
  try {
    await loadOfficeScript();
  } catch {
    return null;
  }

  const office = getOffice();
  if (!office?.onReady) return null;

  const waitMs = Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : READY_TIMEOUT_MS;

  return await new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), waitMs);
    try {
      office.onReady(() => {
        window.clearTimeout(timer);
        resolve(office);
      });
    } catch {
      window.clearTimeout(timer);
      resolve(null);
    }
  });
}

/**
 * messageParent only after onReady — never touch Office.context earlier.
 * Passes explicit `targetOrigin` on DialogAPI 1.2+ hosts so bridge tokens
 * are only delivered to the SmartCRM parent origin.
 */
export async function messageParentSafe(
  message: string,
  timeoutMs: number = 4_000,
): Promise<boolean> {
  const office = await whenOfficeReady(timeoutMs);
  if (!office?.context?.ui?.messageParent) return false;
  try {
    const targetOrigin =
      typeof window !== "undefined" ? window.location.origin : undefined;
    if (targetOrigin) {
      try {
        (
          office.context.ui.messageParent as (
            msg: string,
            options?: { targetOrigin?: string },
          ) => void
        )(message, { targetOrigin });
        return true;
      } catch {
        /* DialogAPI 1.1 hosts reject the second options argument — fall back */
      }
    }
    office.context.ui.messageParent(message);
    return true;
  } catch {
    return false;
  }
}

/**
 * Validates `event.origin` on Office.js `DialogMessageReceived` events.
 * Fails closed when `origin` is missing, malformed, or does not strictly match `expectedOrigin`.
 */
export function isTrustedDialogMessageOrigin(
  arg: unknown,
  expectedOrigin: string,
): boolean {
  if (!arg || typeof arg !== "object") return false;
  const origin = "origin" in arg ? (arg as { origin?: unknown }).origin : undefined;
  if (typeof origin !== "string" || !origin.trim()) return false;
  try {
    const actual = new URL(origin);
    const expected = new URL(expectedOrigin);
    if (actual.protocol !== "http:" && actual.protocol !== "https:") return false;
    return actual.origin === expected.origin;
  } catch {
    return false;
  }
}

/**
 * Scrub any legacy session token left in `window.sessionStorage` from prior builds.
 * Sessions are now strictly HttpOnly cookies set by `/api/outlook/dialog-bridge/claim`.
 */
export function clearLegacyOutlookSessionStorage(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(LEGACY_OUTLOOK_SESSION_STORAGE_KEY);
  } catch {
    /* WebKit private mode / restricted storage */
  }
}
