import { readFileSync } from "node:fs";
import { join } from "node:path";

import { NextResponse, type NextRequest } from "next/server";

/**
 * Receives the browser crashes caught by app/error.tsx and app/global-error.tsx
 * (lib/client-error.ts) and writes one JSON line per report to the web
 * container's log, so they can be read with:
 *
 *   docker logs pma-web 2>&1 | grep '"client-error"'
 *
 * `staleTab: true` means the tab was loaded from an older deploy than the one
 * serving now (its buildId differs from this server's).
 *
 * Public on purpose (crashes also happen without a session): the body is
 * capped, reports are rate-limited per IP, and nothing is stored.
 */

let cachedServerBuild: string | null | undefined;

function serverBuildId(): string | null {
  if (cachedServerBuild === undefined) {
    try {
      cachedServerBuild = readFileSync(join(process.cwd(), ".next", "BUILD_ID"), "utf8").trim() || null;
    } catch {
      cachedServerBuild = null;
    }
  }
  return cachedServerBuild;
}

const MAX_BYTES = 8_192;
const WINDOW_MS = 10 * 60_000;
const MAX_REPORTS_PER_WINDOW = 20;
const MAX_TRACKED_IPS = 2_000;

const recentByIp = new Map<string, { since: number; count: number }>();

function allow(ip: string, now: number): boolean {
  const slot = recentByIp.get(ip);
  if (!slot || now - slot.since > WINDOW_MS) {
    if (recentByIp.size >= MAX_TRACKED_IPS) recentByIp.clear();
    recentByIp.set(ip, { since: now, count: 1 });
    return true;
  }
  slot.count += 1;
  return slot.count <= MAX_REPORTS_PER_WINDOW;
}

/** The body as text, or null when it exceeds `max` bytes (read stops there). */
async function readCapped(req: NextRequest, max: number): Promise<string | null> {
  const reader = req.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

export async function POST(req: NextRequest) {
  const ip = req.headers.get("x-real-ip") ?? "unknown";
  if (!allow(ip, Date.now())) return new NextResponse(null, { status: 429 });
  if (Number(req.headers.get("content-length") ?? 0) > MAX_BYTES) {
    return new NextResponse(null, { status: 413 });
  }

  const text = await readCapped(req, MAX_BYTES);
  if (text === null) return new NextResponse(null, { status: 413 });

  let report: unknown = text;
  try {
    report = JSON.parse(text);
  } catch {
    // Keep the raw (capped) text.
  }
  const serverBuild = serverBuildId();
  const tabBuild = report && typeof report === "object" ? (report as { build?: unknown }).build : undefined;
  const staleTab = serverBuild && typeof tabBuild === "string" ? tabBuild !== serverBuild : null;
  console.error(JSON.stringify({
    msg: "client-error",
    time: new Date().toISOString(),
    ip,
    serverBuild,
    staleTab,
    report,
  }));
  return new NextResponse(null, { status: 204 });
}
