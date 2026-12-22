/**
 * Persist Attention "No Action" dismissals so items leave the queue
 * until the underlying signal changes (new id) or the user clears storage.
 */

const STORAGE_KEY = "smartcrm-attention-dismissed";
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function subscribeDismissedAttention(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function readStorage(): Storage | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function readIds(): string[] {
  const storage = readStorage();
  if (!storage) return [];
  const raw = storage.getItem(STORAGE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((entry): entry is string => typeof entry === "string")
      : [];
  } catch {
    return [];
  }
}

function writeIds(ids: string[]): void {
  const storage = readStorage();
  if (!storage) return;
  storage.setItem(STORAGE_KEY, JSON.stringify(ids));
  emit();
}

export function isAttentionItemDismissed(id: string): boolean {
  return readIds().includes(id);
}

export function listDismissedAttentionIds(): string[] {
  return readIds();
}

/** User chose No Action — hide this attention item from queues. */
export function dismissAttentionItem(id: string): void {
  if (!id) return;
  const ids = readIds();
  if (ids.includes(id)) return;
  ids.push(id);
  writeIds(ids);
}

export function restoreAttentionItem(id: string): void {
  if (!id) return;
  const next = readIds().filter((entry) => entry !== id);
  writeIds(next);
}

export function mergeDismissedAttentionIds(ids: string[]): void {
  const current = new Set(readIds());
  let changed = false;
  for (const id of ids) {
    if (!id || current.has(id)) continue;
    current.add(id);
    changed = true;
  }
  if (changed) writeIds([...current]);
}

export async function hydrateAttentionSetAside(userEmail?: string): Promise<void> {
  const query = userEmail ? `?userEmail=${encodeURIComponent(userEmail)}` : "";
  const response = await fetch(`/api/attention/set-aside${query}`, { credentials: "include" });
  if (!response.ok) return;
  const body = (await response.json()) as { ids?: unknown };
  if (!Array.isArray(body.ids)) return;
  mergeDismissedAttentionIds(body.ids.filter((id): id is string => typeof id === "string"));
}

export async function persistAttentionSetAside(
  id: string,
  user?: { email?: string; displayName?: string; note?: string },
): Promise<boolean> {
  try {
    const response = await fetch("/api/attention/set-aside", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id,
        note: user?.note,
        userEmail: user?.email,
        userDisplayName: user?.displayName,
      }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export async function forgetAttentionSetAside(id: string, userEmail?: string): Promise<boolean> {
  try {
    const response = await fetch("/api/attention/set-aside", {
      method: "DELETE",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id, userEmail }),
    });
    return response.ok;
  } catch {
    return false;
  }
}

export function filterDismissedAttentionItems<T extends { id: string }>(items: T[]): T[] {
  const dismissed = new Set(readIds());
  if (dismissed.size === 0) return items;
  return items.filter((item) => !dismissed.has(item.id));
}
