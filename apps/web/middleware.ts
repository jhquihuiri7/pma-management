import { NextResponse, type NextRequest } from "next/server";

import { isAuthPath, isPublicPath } from "./lib/route-access";

/**
 * Edge middleware: presence-only check of the session cookies issued by
 * apps/api. The real authentication and authorization (role/app) happen on
 * the backend; here we only avoid serving protected page shells to obviously
 * unauthenticated browsers and short-circuit redirects.
 *
 * We deliberately do NOT validate the JWT signature here — that requires the
 * Node crypto module which is unavailable in the Edge runtime, and any client
 * could in theory present an expired/forged token, but apps/api will reject
 * it on every data fetch.
 *
 * Rules:
 *  - Without a session cookie: every route is blocked except the auth pages
 *    and the public sections (lib/route-access.ts).
 *  - With one: "/" redirects to "/select-app"; everything else renders,
 *    the auth pages included (see below).
 */

const ACCESS_COOKIE = "pma_access";
// The session itself: it lives 7 days (JWT_REFRESH_TTL) and every API call
// renews the access cookie from it. The access cookie lives only 15 minutes
// (JWT_ACCESS_TTL), so checking it alone sent people to /login whenever they
// navigated after 15 minutes without an API call — while their session was
// still alive (nginx/API logs, 2026-11-25..30: 19 bounces with a live session,
// 15 of them retyped the password). The page now loads; its first API call
// gets a 401, renews the access cookie and retries. If the session really is
// over, AuthProvider sends the browser to /login.
const REFRESH_COOKIE = "pma_refresh";

// The auth pages (/login, /forgot-password, /reset-password, /set-password)
// always render, cookie or not: a cookie's presence says nothing about whether
// the API still accepts it. Bouncing them to /select-app on a dead cookie made
// /login ⇄ /select-app loop on "Cargando..." and turned "¿Olvidaste tu
// contraseña?" into a link back to the login. The login page asks the API
// (AuthProvider's /auth/me) and forwards a valid session itself; the token
// pages must work even while another session is open in the same browser.

export default function middleware(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const hasSessionCookie = Boolean(
    req.cookies.get(ACCESS_COOKIE)?.value || req.cookies.get(REFRESH_COOKIE)?.value
  );
  if (hasSessionCookie) {
    // Logged in: the landing route funnels to select-app.
    if (pathname === "/") return NextResponse.redirect(new URL("/select-app", req.url));
    return NextResponse.next();
  }

  // Not logged in: only the auth pages and public sections are allowed through.
  if (isAuthPath(pathname) || isPublicPath(pathname)) return NextResponse.next();

  const loginUrl = new URL("/login", req.url);
  loginUrl.searchParams.set("next", pathname);
  return NextResponse.redirect(loginUrl);
}

export const config = {
  // Run on every route except Next internals, the API proxy, and static files.
  matcher: ["/((?!api|_next/static|_next/image|favicon.ico|fonts|.*\\..*).*)"],
};
