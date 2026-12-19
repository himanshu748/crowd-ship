/**
 * Public app URL helpers. NEXT_PUBLIC_APP_URL is optional: the server falls
 * back to the request origin and the browser falls back to window.location.origin.
 */

/** Trim and strip trailing slashes; returns null when unset or blank. */
export function normalizeAppUrl(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  if (!trimmed) return null;
  return trimmed.replace(/\/+$/, "");
}

/** Browser-side app URL: NEXT_PUBLIC_APP_URL if set, else the current origin. */
export function getBrowserAppUrl(): string {
  const configured = normalizeAppUrl(process.env.NEXT_PUBLIC_APP_URL);
  if (configured) return configured;
  if (typeof window !== "undefined") return window.location.origin;
  return "";
}

/**
 * Server-side app URL: NEXT_PUBLIC_APP_URL if set, else the request origin.
 * Honours x-forwarded-proto / x-forwarded-host when running behind a proxy.
 */
export function getRequestAppUrl(request: Request): string {
  const configured = normalizeAppUrl(process.env.NEXT_PUBLIC_APP_URL);
  if (configured) return configured;

  const url = new URL(request.url);
  const proto = request.headers
    .get("x-forwarded-proto")
    ?.split(",")[0]
    ?.trim();
  const host = request.headers
    .get("x-forwarded-host")
    ?.split(",")[0]
    ?.trim();
  if (host) {
    const scheme = proto || url.protocol.replace(/:$/, "");
    return `${scheme}://${host}`;
  }
  return url.origin;
}
