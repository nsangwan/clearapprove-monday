import { base64UrlDecodeToBytes, base64UrlEncodeBytes, base64UrlEncodeString } from "../monday/jwt";
import type { WorkspaceSessionClaims } from "../shared/workspace-types";

export const WORKSPACE_SESSION_COOKIE = "ca_ws_session";
export const WORKSPACE_SESSION_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
export const WORKSPACE_ID_RE = /^ws-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const DEV_FALLBACK_SECRET = "clearapprove-local-dev-session-secret-only-not-for-prod";

export function resolveWorkspaceSessionSecret(
  env: { MONDAY_SIGNING_SECRET?: string },
  requestUrl?: string
): string {
  const configured = env.MONDAY_SIGNING_SECRET?.trim();
  if (configured && configured.length >= 16) return configured;

  if (requestUrl) {
    try {
      const host = new URL(requestUrl).hostname;
      const isLocalOrTest =
        host === "localhost" ||
        host === "127.0.0.1" ||
        host.endsWith(".test");
      if (!isLocalOrTest) {
        throw new Error(
          "WORKSPACE_SIGNING_SECRET_MISSING: Signing secret must be configured in production."
        );
      }
    } catch (err) {
      if (err instanceof Error && err.message.startsWith("WORKSPACE_SIGNING_SECRET_MISSING")) {
        throw err;
      }
    }
  }
  return DEV_FALLBACK_SECRET;
}

export function isAllowedAgentOrigin(request: Request): boolean {
  const origin = request.headers.get("Origin");
  if (!origin) return true; // Same-origin non-browser or server-to-server without Origin
  try {
    const reqUrl = new URL(request.url);
    const origUrl = new URL(origin);
    if (origUrl.origin === reqUrl.origin) return true;
    const allowedHosts = new Set([
      "clearapprove.pistacks.com",
      "clearapprove.preps.in",
    ]);
    if (origUrl.protocol === "https:" && allowedHosts.has(origUrl.hostname)) {
      return true;
    }
    if (
      (reqUrl.hostname === "localhost" || reqUrl.hostname === "127.0.0.1") &&
      (origUrl.hostname === "localhost" || origUrl.hostname === "127.0.0.1")
    ) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export function parseCookieValue(cookieHeader: string | null, name: string): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(";");
  for (const part of parts) {
    const eq = part.indexOf("=");
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    if (key === name) {
      return decodeURIComponent(part.slice(eq + 1).trim());
    }
  }
  return null;
}

export async function signWorkspaceSessionToken(
  claims: WorkspaceSessionClaims,
  secret: string
): Promise<string> {
  const headerB64 = base64UrlEncodeString(JSON.stringify({ alg: "HS256", typ: "CAWS" }));
  const payloadB64 = base64UrlEncodeString(JSON.stringify(claims));
  const input = `${headerB64}.${payloadB64}`;
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(input));
  return `${input}.${base64UrlEncodeBytes(new Uint8Array(sig))}`;
}

export async function verifyWorkspaceSessionToken(
  token: string | null | undefined,
  secret: string,
  nowMs: number = Date.now()
): Promise<WorkspaceSessionClaims | null> {
  if (!token || !token.trim()) return null;
  const parts = token.trim().split(".");
  if (parts.length !== 3) return null;
  const [headerSeg, payloadSeg, sigSeg] = parts;

  try {
    const header = JSON.parse(new TextDecoder().decode(base64UrlDecodeToBytes(headerSeg))) as {
      alg?: string;
      typ?: string;
    };
    if (header.alg !== "HS256" || header.typ !== "CAWS") return null;

    const key = await crypto.subtle.importKey(
      "raw",
      new TextEncoder().encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"]
    );
    const sigBytes = base64UrlDecodeToBytes(sigSeg);
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      sigBytes,
      new TextEncoder().encode(`${headerSeg}.${payloadSeg}`)
    );
    if (!ok) return null;

    const claims = JSON.parse(
      new TextDecoder().decode(base64UrlDecodeToBytes(payloadSeg))
    ) as WorkspaceSessionClaims;
    if (
      !claims ||
      typeof claims.workspaceId !== "string" ||
      !WORKSPACE_ID_RE.test(claims.workspaceId) ||
      typeof claims.sessionId !== "string" ||
      !claims.sessionId ||
      typeof claims.actorId !== "string" ||
      typeof claims.expiresAt !== "number"
    ) {
      return null;
    }
    if (nowMs >= claims.expiresAt) return null;
    return claims;
  } catch {
    return null;
  }
}

export function buildSessionCookieHeader(
  token: string,
  requestUrl: string,
  maxAgeSeconds = Math.floor(WORKSPACE_SESSION_TTL_MS / 1000)
): string {
  const isHttps = requestUrl.startsWith("https://");
  const attrs = [
    `${WORKSPACE_SESSION_COOKIE}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAgeSeconds}`,
  ];
  if (isHttps) attrs.push("Secure");
  return attrs.join("; ");
}

export function buildClearSessionCookieHeader(requestUrl: string): string {
  return buildSessionCookieHeader("", requestUrl, 0);
}

export async function verifyWorkspaceRequestSession(
  request: Request,
  expectedWorkspaceId: string,
  env: { MONDAY_SIGNING_SECRET?: string }
): Promise<WorkspaceSessionClaims | null> {
  if (!WORKSPACE_ID_RE.test(expectedWorkspaceId)) return null;
  const cookieToken = parseCookieValue(
    request.headers.get("Cookie"),
    WORKSPACE_SESSION_COOKIE
  );
  const claims = await verifyWorkspaceSessionToken(
    cookieToken,
    resolveWorkspaceSessionSecret(env, request.url)
  );
  if (!claims || claims.workspaceId !== expectedWorkspaceId) return null;
  return claims;
}
