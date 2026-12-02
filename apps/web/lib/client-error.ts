/**
 * What happens when a page crashes in the browser (the white screen that used
 * to say "Application error: a client-side exception has occurred").
 *
 * People fixed it themselves by reloading, and the error never reached any
 * server log. Typical cause, seen 2026-11-30: a tab opened before a deploy
 * mixes its old code with chunks of the new build. A reload loads the new
 * build, so app/error.tsx and app/global-error.tsx now reload once on their
 * own and send the error to /api/client-error (logged by pma-web).
 */

export const CLIENT_ERROR_ENDPOINT = "/api/client-error";

const AUTO_RELOAD_KEY = "sigtar:auto-reload-at";
/** A page that crashes again within this window shows the message instead of reloading again. */
export const AUTO_RELOAD_COOLDOWN_MS = 60_000;

type ReloadStorage = Pick<Storage, "getItem" | "setItem">;

function tabStorage(): ReloadStorage | null {
  try {
    return window.sessionStorage;
  } catch {
    return null; // storage disabled: never auto-reload, so it cannot loop
  }
}

/** True if this crash may reload the page: at most once per cooldown in this tab. */
export function claimAutoReload(
  storage: ReloadStorage | null = tabStorage(),
  now: number = Date.now()
): boolean {
  if (!storage) return false;
  try {
    const last = Number(storage.getItem(AUTO_RELOAD_KEY));
    if (last > 0 && now - last < AUTO_RELOAD_COOLDOWN_MS) return false;
    storage.setItem(AUTO_RELOAD_KEY, String(now));
    return true;
  } catch {
    return false;
  }
}

export interface ClientErrorReport {
  boundary: "page" | "global";
  autoReload: boolean;
  name: string;
  message: string;
  digest?: string;
  stack?: string;
  /** Path only: query strings can carry tokens (/reset-password?token=…). */
  path: string;
  /** Next's buildId of the page this tab loaded; the API route compares it with its own. */
  build?: string;
  userAgent: string;
}

/**
 * The buildId the tab was loaded with. Next passes it to the app router as a
 * prop in the inline payload (`self.__next_f`), which stays there after client
 * navigations. Not the webpack runtime's file name: that one did not change
 * across the 2026-11-30 deploys, so it could not tell an old tab apart.
 */
export function pageBuildId(
  payload: unknown = (globalThis as { __next_f?: unknown }).__next_f
): string | undefined {
  if (!Array.isArray(payload)) return undefined;
  for (const part of payload) {
    const text = Array.isArray(part) ? part[1] : undefined;
    if (typeof text !== "string") continue;
    const match = /"buildId":"([^"]+)"/.exec(text);
    if (match) return match[1];
  }
  return undefined;
}

export function buildClientErrorReport(
  error: unknown,
  details: Pick<ClientErrorReport, "boundary" | "autoReload">
): ClientErrorReport {
  const err = error instanceof Error ? error : new Error(String(error));
  return {
    ...details,
    name: err.name,
    message: err.message.slice(0, 500),
    digest: (err as Error & { digest?: string }).digest,
    stack: err.stack?.slice(0, 3_000),
    path: window.location.pathname,
    build: pageBuildId(),
    userAgent: navigator.userAgent,
  };
}

/** Fire-and-forget; survives the reload that usually follows (sendBeacon). */
export function reportClientError(
  error: unknown,
  details: Pick<ClientErrorReport, "boundary" | "autoReload">
): void {
  try {
    const body = JSON.stringify(buildClientErrorReport(error, details));
    const sent = navigator.sendBeacon?.(
      CLIENT_ERROR_ENDPOINT,
      new Blob([body], { type: "application/json" })
    );
    if (!sent) {
      void fetch(CLIENT_ERROR_ENDPOINT, {
        method: "POST",
        body,
        headers: { "content-type": "application/json" },
        keepalive: true,
      }).catch(() => undefined);
    }
  } catch {
    // An error screen must never throw while reporting.
  }
}
