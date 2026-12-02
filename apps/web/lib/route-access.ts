/**
 * Which pages need a session. Shared by the edge middleware and AuthProvider,
 * so the server-side redirect and the client-side one agree on what is public.
 */

// Pages reachable without a session (login flow). Everything else is gated.
const AUTH_PATHS = [
  "/login",
  "/forgot-password",
  "/reset-password",
  "/set-password",
];

// Sections browsable without a session. The Geoportal and the Gestión de
// residuos module (/protocolo-limpieza, since 2026-11-15) are public in
// read-only mode; edit/delete/add controls are gated client-side and on the API.
const PUBLIC_PREFIX_PATHS = ["/geo", "/protocolo-limpieza", "/simat"];

// Exact public pages. Keep the results subtree protected: using the prefix
// matcher for /plan-familiar would also expose /plan-familiar/resultados, and
// for /riesgos it would expose /riesgos/admin. Only the two forms are open.
const PUBLIC_EXACT_PATHS = [
  "/plan-familiar",
  "/riesgos",
  "/riesgos/recursos",
  "/riesgos/delegados",
  // Reporte territorial COE: only the report form; /coe-reporte/tablero stays gated.
  "/coe-reporte",
  "/coe-reporte/reporte",
];

function matchesPrefix(pathname: string, prefixes: string[]) {
  return prefixes.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function isAuthPath(pathname: string) {
  return matchesPrefix(pathname, AUTH_PATHS);
}

export function isPublicPath(pathname: string) {
  return PUBLIC_EXACT_PATHS.includes(pathname) || matchesPrefix(pathname, PUBLIC_PREFIX_PATHS);
}

/** A page that sends a visitor without a session to /login. */
export function isProtectedPath(pathname: string) {
  return !isAuthPath(pathname) && !isPublicPath(pathname);
}
