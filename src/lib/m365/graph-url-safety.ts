/**
 * Only attach Graph Bearer tokens to Microsoft Graph (or validated SharePoint
 * tenant) HTTPS hosts — never to arbitrary http(s) URLs from delta/next links.
 */

const DEFAULT_GRAPH_HOSTS = new Set([
  "graph.microsoft.com",
  "graph.microsoft.us",
]);

function isMicrosoftGraphOrSharePointHost(host: string): boolean {
  const normalized = host.toLowerCase();
  if (DEFAULT_GRAPH_HOSTS.has(normalized)) return true;
  if (normalized.endsWith(".graph.microsoft.com")) return true;
  if (normalized.endsWith(".graph.microsoft.us")) return true;
  if (normalized.endsWith(".sharepoint.com")) return true;
  if (normalized.endsWith(".sharepoint-df.com")) return true;
  if (normalized.endsWith(".office.com")) return true;
  if (normalized.endsWith(".office365.com")) return true;
  return false;
}

function isTrustedHost(host: string, configuredGraphBase?: string): boolean {
  if (isMicrosoftGraphOrSharePointHost(host)) return true;

  // Env Graph base may only expand trust when it itself is a Microsoft host
  // (national clouds). Never allow an arbitrary MICROSOFT_GRAPH_BASE_URL to
  // authorize Bearer exfiltration to a non-Microsoft host.
  if (!configuredGraphBase?.trim()) return false;
  try {
    const configured = new URL(
      configuredGraphBase.startsWith("http")
        ? configuredGraphBase
        : `https://${configuredGraphBase}`,
    );
    return (
      configured.protocol === "https:" &&
      isMicrosoftGraphOrSharePointHost(configured.hostname) &&
      host.toLowerCase() === configured.hostname.toLowerCase()
    );
  } catch {
    return false;
  }
}

export function isTrustedGraphBearerUrl(
  url: string,
  configuredGraphBase?: string,
): boolean {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:") return false;
    return isTrustedHost(parsed.hostname, configuredGraphBase);
  } catch {
    return false;
  }
}

export function assertTrustedGraphBearerUrl(
  url: string,
  configuredGraphBase?: string,
): void {
  if (!isTrustedGraphBearerUrl(url, configuredGraphBase)) {
    throw new Error(
      `Refusing to send Microsoft Graph Bearer token to untrusted URL host (expected graph.microsoft.com or validated SharePoint tenant host)`,
    );
  }
}
