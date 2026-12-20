export interface MondayJwtClaims {
  exp?: number;
  iat?: number;
  nbf?: number;
  aud?: string;
  dat?: {
    client_id?: string;
    user_id?: number | string;
    account_id?: number | string;
    slug?: string;
    app_id?: number | string;
    app_version_id?: number | string;
    install_id?: number | string;
    is_admin?: boolean;
    is_view_only?: boolean;
    is_guest?: boolean;
    user_kind?: string;
    board_id?: number | string;
    item_id?: number | string;
  };
  // Webhook JWTs on monday.com may also carry top-level accountId / userId
  accountId?: number | string;
  userId?: number | string;
  boardId?: number | string;
  itemId?: number | string;
}

export interface MondaySessionContext {
  authenticated: boolean;
  authMode: "monday_jwt" | "sandbox";
  accountId: string;
  userId: string;
  userName: string;
  userRole: string;
  boardId: string;
  itemId?: string;
  slug?: string;
  isAdmin: boolean;
  isViewOnly: boolean;
}

export class MondayJwtError extends Error {
  readonly code:
    | "MISSING_TOKEN"
    | "MALFORMED_TOKEN"
    | "UNSUPPORTED_ALG"
    | "INVALID_SIGNATURE"
    | "TOKEN_EXPIRED"
    | "TOKEN_NOT_YET_VALID";

  constructor(
    code: MondayJwtError["code"],
    message: string
  ) {
    super(message);
    this.name = "MondayJwtError";
    this.code = code;
  }
}

export function base64UrlEncodeBytes(bytes: Uint8Array): string {
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

export function base64UrlEncodeString(text: string): string {
  return base64UrlEncodeBytes(new TextEncoder().encode(text));
}

export function base64UrlDecodeToBytes(segment: string): Uint8Array {
  if (!/^[A-Za-z0-9_-]+$/.test(segment)) {
    throw new MondayJwtError("MALFORMED_TOKEN", "JWT segment contains invalid base64url characters.");
  }
  const paddedLength = segment.length + ((4 - (segment.length % 4)) % 4);
  const base64 = segment.replace(/-/g, "+").replace(/_/g, "/").padEnd(paddedLength, "=");
  let binary: string;
  try {
    binary = atob(base64);
  } catch {
    throw new MondayJwtError("MALFORMED_TOKEN", "JWT segment could not be base64url decoded.");
  }
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export async function signMondayJwtHs256(
  claims: MondayJwtClaims,
  signingSecret: string
): Promise<string> {
  const headerB64 = base64UrlEncodeString(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const payloadB64 = base64UrlEncodeString(JSON.stringify(claims));
  const signingInput = `${headerB64}.${payloadB64}`;

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(signingSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sigBuffer = await crypto.subtle.sign(
    "HMAC",
    key,
    new TextEncoder().encode(signingInput)
  );
  const sigB64 = base64UrlEncodeBytes(new Uint8Array(sigBuffer));
  return `${signingInput}.${sigB64}`;
}

export async function verifyMondayJwtHs256(
  rawAuthorizationOrToken: string | null | undefined,
  signingSecret: string,
  options?: { nowEpochSeconds?: number; clockSkewSeconds?: number }
): Promise<MondayJwtClaims> {
  if (!rawAuthorizationOrToken || !rawAuthorizationOrToken.trim()) {
    throw new MondayJwtError(
      "MISSING_TOKEN",
      "Missing monday.com session Authorization header. Open ClearApprove inside monday.com or supply a signed HS256 session JWT."
    );
  }

  const trimmed = rawAuthorizationOrToken.trim();
  const token = trimmed.toLowerCase().startsWith("bearer ")
    ? trimmed.slice(7).trim()
    : trimmed;

  const parts = token.split(".");
  if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) {
    throw new MondayJwtError(
      "MALFORMED_TOKEN",
      "Authorization token must be a 3-segment JWT (header.payload.signature)."
    );
  }

  const [headerSeg, payloadSeg, signatureSeg] = parts;
  let headerObj: { alg?: unknown; typ?: unknown };
  try {
    headerObj = JSON.parse(new TextDecoder().decode(base64UrlDecodeToBytes(headerSeg))) as {
      alg?: unknown;
      typ?: unknown;
    };
  } catch (err) {
    if (err instanceof MondayJwtError) throw err;
    throw new MondayJwtError("MALFORMED_TOKEN", "JWT header is not valid JSON.");
  }

  if (headerObj.alg !== "HS256") {
    throw new MondayJwtError(
      "UNSUPPORTED_ALG",
      `Unsupported JWT algorithm "${String(headerObj.alg ?? "none")}". ClearApprove strictly requires HS256.`
    );
  }

  const signatureBytes = base64UrlDecodeToBytes(signatureSeg);
  const signingInputBytes = new TextEncoder().encode(`${headerSeg}.${payloadSeg}`);

  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(signingSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"]
  );

  const isSignatureValid = await crypto.subtle.verify(
    "HMAC",
    key,
    signatureBytes,
    signingInputBytes
  );

  if (!isSignatureValid) {
    throw new MondayJwtError(
      "INVALID_SIGNATURE",
      "JWT HMAC-SHA256 signature verification failed against MONDAY_SIGNING_SECRET."
    );
  }

  let claims: MondayJwtClaims;
  try {
    claims = JSON.parse(
      new TextDecoder().decode(base64UrlDecodeToBytes(payloadSeg))
    ) as MondayJwtClaims;
  } catch (err) {
    if (err instanceof MondayJwtError) throw err;
    throw new MondayJwtError("MALFORMED_TOKEN", "JWT payload is not valid JSON.");
  }

  const nowSec = options?.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  const skew = options?.clockSkewSeconds ?? 30;

  if (typeof claims.exp === "number" && nowSec > claims.exp + skew) {
    throw new MondayJwtError(
      "TOKEN_EXPIRED",
      "monday.com session token has expired. Refresh the monday.com board or item view to obtain a fresh session token."
    );
  }

  if (typeof claims.nbf === "number" && nowSec + skew < claims.nbf) {
    throw new MondayJwtError(
      "TOKEN_NOT_YET_VALID",
      "monday.com session token nbf (not-before) timestamp is in the future."
    );
  }

  return claims;
}

export async function resolveRequestSession(
  request: Request,
  signingSecret: string | undefined
): Promise<MondaySessionContext> {
  const url = new URL(request.url);
  const headerAccount =
    request.headers.get("X-Monday-Account-Id") ??
    url.searchParams.get("accountId") ??
    "demo-acct-100";
  const headerBoard =
    request.headers.get("X-Monday-Board-Id") ??
    url.searchParams.get("boardId") ??
    "board-procurement-2027";
  const headerUser =
    request.headers.get("X-Monday-User-Id") ?? "usr-finance-lead";
  const headerUserName =
    request.headers.get("X-Monday-User-Name") ?? "Jordan Patel";
  const headerRole =
    request.headers.get("X-Monday-User-Role") ?? "Finance Lead";

  if (signingSecret && signingSecret.trim().length > 0) {
    const authHeader = request.headers.get("Authorization");
    const claims = await verifyMondayJwtHs256(authHeader, signingSecret.trim());
    const dat = claims.dat ?? {};
    const accountId = String(dat.account_id ?? claims.accountId ?? "");
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(accountId)) {
      throw new MondayJwtError("MALFORMED_TOKEN", "A signed monday.com account ID is required.");
    }
    const userId = String(dat.user_id ?? claims.userId ?? "");
    if (!userId) throw new MondayJwtError("MALFORMED_TOKEN", "A signed monday.com user ID is required.");
    const boardId = String(dat.board_id ?? claims.boardId ?? headerBoard);
    const itemId =
      dat.item_id !== undefined
        ? String(dat.item_id)
        : claims.itemId !== undefined
          ? String(claims.itemId)
          : undefined;

    return {
      authenticated: true,
      authMode: "monday_jwt",
      accountId,
      userId,
      userName: request.headers.get("X-Monday-User-Name") ?? `Monday User #${userId}`,
      userRole: headerRole,
      boardId,
      itemId,
      slug: dat.slug,
      isAdmin: Boolean(dat.is_admin ?? true),
      isViewOnly: Boolean(dat.is_view_only ?? false),
    };
  }

  return {
    authenticated: true,
    authMode: "sandbox",
    accountId: headerAccount,
    userId: headerUser,
    userName: headerUserName,
    userRole: headerRole,
    boardId: headerBoard,
    itemId: url.searchParams.get("itemId") ?? undefined,
    isAdmin: true,
    isViewOnly: false,
  };
}
