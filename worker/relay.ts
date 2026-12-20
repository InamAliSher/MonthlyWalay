// Monthly Walay sync relay: shared handler for the Pages Function
// (functions/api/sync/[[path]].ts, same-origin /api/sync) and the
// standalone Worker (worker/sync-worker.ts, root paths).
//
// Stores ciphertext ops only. It cannot read names, numbers or amounts.
// Auth: bearer token derived on-device under a separate HKDF label;
// D1 keeps only SHA-256(token). Household isolation is by householdId
// + token hash check on every request. Same-origin only: no CORS.
//
// API (paths below are after the base path, e.g. /api/sync):
//   POST   /v1/households  { householdId, authToken }
//          Idempotent create: 201 new, 200 same token again,
//          409 if the id exists under a different token.
//   POST   /v1/ops         Bearer, { householdId, ops: [{ id, ciphertext }] }
//          Max 100 ops, INSERT OR IGNORE (retries never duplicate).
//   GET    /v1/ops?householdId=&after=&limit=   Bearer
//          Page max 500, returns { ops, cursor, hasMore }.
//   DELETE /v1/household   Bearer, { householdId }
//          Deletes ops + household. Repeating it returns 401
//          (the household is gone), which clients may treat as done.

export interface RelayStatement {
  bind(...values: unknown[]): RelayStatement;
  run(): Promise<{ meta?: { changes?: number } }>;
  first<T>(): Promise<T | null>;
  all<T>(): Promise<{ results: T[] }>;
}

export interface RelayDb {
  prepare(sql: string): RelayStatement;
  batch?(statements: RelayStatement[]): Promise<unknown[]>;
}

export interface RelayEnv {
  DB: RelayDb;
}

export const MAX_OPS_PER_PUSH = 100;
export const MAX_PAGE = 500;
// Ciphertext is base64url(iv || AES-GCM ct). A genesis snapshot op can
// be large, so the per-op bound is generous; the body bound below is
// what caps a single request.
export const MAX_CIPHERTEXT_CHARS = 1024 * 1024;
const MIN_CIPHERTEXT_CHARS = 38; // 12-byte iv + 16-byte GCM tag, base64url
const MAX_OPS_BODY_BYTES = 4 * 1024 * 1024;
const MAX_SMALL_BODY_BYTES = 4 * 1024;
const MAX_OPS_PER_HOUSEHOLD = 100_000;
const MAX_PULL_PAGE_CHARS = 2 * 1024 * 1024;

// Real client values: householdId is base64url(16 bytes) = 22 chars,
// authToken is base64url(32 bytes) = 43 chars, op ids look like
// "deviceId:hlcMs:hlcCounter:counter:rand". Bounds leave headroom for
// format evolution without accepting arbitrary junk.
const HOUSEHOLD_ID_RE = /^[A-Za-z0-9_-]{8,128}$/;
const AUTH_TOKEN_RE = /^[A-Za-z0-9_-]{32,128}$/;
const OP_ID_RE = /^[A-Za-z0-9._:-]{8,200}$/;
const CIPHERTEXT_RE = /^[A-Za-z0-9_-]+$/;
const BEARER_RE = /^Bearer ([A-Za-z0-9_-]{32,128})$/i;
const CURSOR_RE = /^\d{1,15}$/;
// Compared against when the household does not exist, so a missing id
// and a wrong token take the same path and return the same 401.
const DUMMY_HASH = "0".repeat(64);

const json = (body: unknown, status = 200, extraHeaders: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      // Pages _headers does not apply to Function responses, so the
      // relay carries its own hardening. JSON only: nothing may
      // frame, script or form-post this response.
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      "x-frame-options": "DENY",
      "cross-origin-opener-policy": "same-origin",
      "strict-transport-security": "max-age=31536000; includeSubDomains",
      "permissions-policy": "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
      ...extraHeaders
    }
  });

const fail = (status: number, error: string, extraHeaders?: Record<string, string>): Response => json({ error }, status, extraHeaders);

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** Constant-time compare for equal-format hex hashes. */
function timingSafeEqual(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

type JsonBody = { ok: true; value: unknown } | { ok: false; response: Response };

async function readJsonBody(request: Request, maxBytes: number): Promise<JsonBody> {
  // JSON only. A cross-site form can only send text/plain or
  // form encodings, so this also keeps simple requests from
  // creating junk households. The real client always sends JSON.
  const contentType = (request.headers.get("content-type") ?? "").split(";")[0]!.trim().toLowerCase();
  if (contentType !== "application/json") return { ok: false, response: fail(415, "unsupported_media_type") };
  const declared = Number(request.headers.get("content-length") ?? "0");
  if (Number.isFinite(declared) && declared > maxBytes) return { ok: false, response: fail(413, "payload_too_large") };
  const text = await request.text();
  if (new TextEncoder().encode(text).length > maxBytes) return { ok: false, response: fail(413, "payload_too_large") };
  if (!text.trim()) return { ok: true, value: null };
  try {
    return { ok: true, value: JSON.parse(text) as unknown };
  } catch {
    return { ok: false, response: fail(400, "invalid_json") };
  }
}

async function authorized(env: RelayEnv, request: Request, householdId: string): Promise<boolean> {
  const match = BEARER_RE.exec(request.headers.get("authorization") ?? "");
  if (!match?.[1]) return false;
  const [row, hash] = await Promise.all([
    env.DB.prepare("SELECT auth_hash FROM households WHERE id = ?").bind(householdId).first<{ auth_hash: string }>(),
    sha256Hex(match[1])
  ]);
  const equal = timingSafeEqual(row?.auth_hash ?? DUMMY_HASH, hash);
  return !!row && equal;
}

/** Batch when D1 offers it (transactional), sequential otherwise. */
async function runAll(env: RelayEnv, statements: RelayStatement[]): Promise<void> {
  if (!statements.length) return;
  if (env.DB.batch && statements.length > 1) {
    await env.DB.batch(statements);
    return;
  }
  for (const statement of statements) await statement.run();
}

async function createHousehold(env: RelayEnv, request: Request): Promise<Response> {
  const body = await readJsonBody(request, MAX_SMALL_BODY_BYTES);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "invalid_request");
  const { householdId, authToken } = body.value;
  if (typeof householdId !== "string" || !HOUSEHOLD_ID_RE.test(householdId)) return fail(400, "invalid_household_id");
  if (typeof authToken !== "string" || !AUTH_TOKEN_RE.test(authToken)) return fail(400, "invalid_auth_token");

  const hash = await sha256Hex(authToken);
  const existing = await env.DB.prepare("SELECT auth_hash FROM households WHERE id = ?").bind(householdId).first<{ auth_hash: string }>();
  if (existing) {
    return timingSafeEqual(existing.auth_hash, hash) ? json({ ok: true }) : fail(409, "household_exists");
  }
  // INSERT OR IGNORE + re-check closes the race where two devices of
  // the same household create it at the same moment.
  const inserted = await env.DB.prepare("INSERT OR IGNORE INTO households (id, auth_hash, created_at) VALUES (?, ?, ?)")
    .bind(householdId, hash, new Date().toISOString())
    .run();
  if (inserted.meta?.changes === 1) return json({ ok: true }, 201);
  const raced = await env.DB.prepare("SELECT auth_hash FROM households WHERE id = ?").bind(householdId).first<{ auth_hash: string }>();
  return raced && timingSafeEqual(raced.auth_hash, hash) ? json({ ok: true }) : fail(409, "household_exists");
}

async function pushOps(env: RelayEnv, request: Request): Promise<Response> {
  const body = await readJsonBody(request, MAX_OPS_BODY_BYTES);
  if (!body.ok) return body.response;
  if (!isRecord(body.value)) return fail(400, "invalid_request");
  const { householdId, ops } = body.value;
  if (typeof householdId !== "string" || !HOUSEHOLD_ID_RE.test(householdId)) return fail(400, "invalid_household_id");
  if (!(await authorized(env, request, householdId))) return fail(401, "unauthorized");
  if (!Array.isArray(ops)) return fail(400, "invalid_ops");
  if (ops.length > MAX_OPS_PER_PUSH) return fail(413, "too_many_ops");
  for (const op of ops) {
    if (
      !isRecord(op) ||
      typeof op.id !== "string" ||
      !OP_ID_RE.test(op.id) ||
      typeof op.ciphertext !== "string" ||
      op.ciphertext.length < MIN_CIPHERTEXT_CHARS ||
      op.ciphertext.length > MAX_CIPHERTEXT_CHARS ||
      !CIPHERTEXT_RE.test(op.ciphertext)
    ) {
      return fail(400, "invalid_op");
    }
  }
  const countRow = await env.DB.prepare("SELECT COUNT(*) AS n FROM ops WHERE household_id = ?").bind(householdId).first<{ n: number }>();
  if ((countRow?.n ?? 0) + ops.length > MAX_OPS_PER_HOUSEHOLD) return fail(413, "household_full");
  // INSERT OR IGNORE: retrying a push can never duplicate an op, and a
  // repeated id keeps the first ciphertext (ids are idempotency keys).
  await runAll(
    env,
    ops.map((op) =>
      env.DB.prepare("INSERT OR IGNORE INTO ops (household_id, op_id, ciphertext) VALUES (?, ?, ?)").bind(
        householdId,
        (op as { id: string }).id,
        (op as { ciphertext: string }).ciphertext
      )
    )
  );
  return json({ ok: true, accepted: ops.length });
}

async function pullOps(env: RelayEnv, request: Request, url: URL): Promise<Response> {
  const householdId = url.searchParams.get("householdId") ?? "";
  if (!HOUSEHOLD_ID_RE.test(householdId)) return fail(400, "invalid_household_id");
  const afterRaw = url.searchParams.get("after") ?? "0";
  const limitRaw = url.searchParams.get("limit");
  if (!CURSOR_RE.test(afterRaw)) return fail(400, "invalid_cursor");
  if (limitRaw !== null && !CURSOR_RE.test(limitRaw)) return fail(400, "invalid_limit");
  const after = Number(afterRaw);
  const limit = limitRaw === null ? MAX_PAGE : Math.min(Math.max(Number(limitRaw), 1), MAX_PAGE);
  if (limitRaw !== null && Number(limitRaw) === 0) return fail(400, "invalid_limit");
  if (!(await authorized(env, request, householdId))) return fail(401, "unauthorized");

  // One extra row tells us whether another page exists.
  const { results } = await env.DB.prepare("SELECT seq, op_id, ciphertext FROM ops WHERE household_id = ? AND seq > ? ORDER BY seq LIMIT ?")
    .bind(householdId, after, limit + 1)
    .all<{ seq: number; op_id: string; ciphertext: string }>();
  // Byte-cap the page too: 500 x 1 MiB ops must not become a
  // 500 MB response. At least one op always goes out.
  const page: typeof results = [];
  let chars = 0;
  for (const r of results.slice(0, limit)) {
    if (page.length && chars + r.ciphertext.length > MAX_PULL_PAGE_CHARS) break;
    page.push(r);
    chars += r.ciphertext.length;
  }
  return json({
    ops: page.map((r) => ({ id: r.op_id, ciphertext: r.ciphertext })),
    cursor: page.length ? page[page.length - 1]!.seq : after,
    hasMore: results.length > page.length
  });
}

async function deleteHousehold(env: RelayEnv, request: Request, url: URL): Promise<Response> {
  const body = await readJsonBody(request, MAX_SMALL_BODY_BYTES);
  if (!body.ok) return body.response;
  // Body per contract; query param accepted too because some clients
  // and proxies drop DELETE bodies.
  const fromBody = isRecord(body.value) ? body.value.householdId : undefined;
  const householdId = typeof fromBody === "string" ? fromBody : (url.searchParams.get("householdId") ?? "");
  if (!HOUSEHOLD_ID_RE.test(householdId)) return fail(400, "invalid_household_id");
  if (!(await authorized(env, request, householdId))) return fail(401, "unauthorized");
  // Ops first, explicitly: works even on a database created from the
  // older schema without ON DELETE CASCADE.
  await runAll(env, [
    env.DB.prepare("DELETE FROM ops WHERE household_id = ?").bind(householdId),
    env.DB.prepare("DELETE FROM households WHERE id = ?").bind(householdId)
  ]);
  return json({ ok: true });
}

const ROUTES: Record<string, Record<string, (env: RelayEnv, request: Request, url: URL) => Promise<Response>>> = {
  "/v1/households": { POST: createHousehold },
  "/v1/ops": { POST: pushOps, GET: pullOps },
  "/v1/household": { DELETE: deleteHousehold }
};

/**
 * Handle one relay request. `basePath` is "/api/sync" for the Pages
 * Function and "" for the standalone Worker.
 */
export async function handleRelay(request: Request, env: RelayEnv, basePath = ""): Promise<Response> {
  try {
    if (!env?.DB || typeof env.DB.prepare !== "function") return fail(500, "relay_not_configured");
    const url = new URL(request.url);
    let path = url.pathname;
    if (basePath) {
      if (path === basePath) path = "/";
      else if (path.startsWith(`${basePath}/`)) path = path.slice(basePath.length);
      else return fail(404, "not_found");
    }
    if (path.length > 1 && path.endsWith("/")) path = path.slice(0, -1);

    const route = ROUTES[path];
    if (!route) return fail(404, "not_found");
    const handler = route[request.method];
    if (!handler) return fail(405, "method_not_allowed", { allow: Object.keys(route).join(", ") });
    return await handler(env, request, url);
  } catch {
    // Never leak internals (or anything from the request) in an error.
    console.error("relay internal error");
    return fail(500, "internal_error");
  }
}
