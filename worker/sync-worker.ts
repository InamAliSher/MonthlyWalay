// Monthly Walay sync relay: Cloudflare Worker + D1.
// Stores ciphertext ops only. It cannot read names, numbers or amounts.
// Auth: bearer token derived on-device under a separate HKDF label;
// D1 keeps only SHA-256(token). Household isolation is by householdId
// + token hash check on every request.
interface Env {
  DB: D1Database;
}
interface D1Database {
  prepare(sql: string): {
    bind(...values: unknown[]): {
      run(): Promise<unknown>;
      first<T>(): Promise<T | null>;
      all<T>(): Promise<{ results: T[] }>;
    };
  };
}

const MAX_OPS_PER_PUSH = 100;
const MAX_CIPHERTEXT_BYTES = 64 * 1024;

const json = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function authorized(env: Env, request: Request, householdId: string): Promise<boolean> {
  const token = request.headers.get("authorization")?.replace(/^Bearer /, "");
  if (!token || !householdId) return false;
  const row = await env.DB.prepare("SELECT auth_hash FROM households WHERE id = ?")
    .bind(householdId)
    .first<{ auth_hash: string }>();
  return !!row && row.auth_hash === (await sha256Hex(token));
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);

    if (request.method === "POST" && url.pathname === "/v1/households") {
      const body = (await request.json().catch(() => null)) as { householdId?: string; authToken?: string } | null;
      if (!body?.householdId || !body.authToken) return json({ error: "householdId + authToken chahiye" }, 400);
      // Idempotent create: same household + same token is a no-op,
      // a different token for an existing id is refused.
      const existing = await env.DB.prepare("SELECT auth_hash FROM households WHERE id = ?")
        .bind(body.householdId)
        .first<{ auth_hash: string }>();
      const hash = await sha256Hex(body.authToken);
      if (existing) return existing.auth_hash === hash ? json({ ok: true }) : json({ error: "household maujood hai" }, 409);
      await env.DB.prepare("INSERT INTO households (id, auth_hash, created_at) VALUES (?, ?, ?)")
        .bind(body.householdId, hash, new Date().toISOString())
        .run();
      return json({ ok: true }, 201);
    }

    if (request.method === "POST" && url.pathname === "/v1/ops") {
      const body = (await request.json().catch(() => null)) as {
        householdId?: string;
        ops?: { id: string; ciphertext: string }[];
      } | null;
      if (!body?.householdId || !Array.isArray(body.ops)) return json({ error: "ops chahiye" }, 400);
      if (!(await authorized(env, request, body.householdId))) return json({ error: "unauthorized" }, 401);
      if (body.ops.length > MAX_OPS_PER_PUSH) return json({ error: "bohat zyada ops" }, 413);
      for (const op of body.ops) {
        if (!op.id || typeof op.ciphertext !== "string" || op.ciphertext.length > MAX_CIPHERTEXT_BYTES) {
          return json({ error: "op galat ya bohat bara" }, 400);
        }
      }
      // INSERT OR IGNORE: retrying a push can never duplicate an op.
      for (const op of body.ops) {
        await env.DB.prepare("INSERT OR IGNORE INTO ops (household_id, op_id, ciphertext) VALUES (?, ?, ?)")
          .bind(body.householdId, op.id, op.ciphertext)
          .run();
      }
      return json({ ok: true, accepted: body.ops.length });
    }

    if (request.method === "GET" && url.pathname === "/v1/ops") {
      const householdId = url.searchParams.get("householdId") ?? "";
      const after = Number(url.searchParams.get("after") ?? "0");
      if (!(await authorized(env, request, householdId))) return json({ error: "unauthorized" }, 401);
      const { results } = await env.DB.prepare(
        "SELECT seq, op_id, ciphertext FROM ops WHERE household_id = ? AND seq > ? ORDER BY seq LIMIT 500"
      )
        .bind(householdId, Number.isFinite(after) ? after : 0)
        .all<{ seq: number; op_id: string; ciphertext: string }>();
      return json({
        ops: results.map((r) => ({ id: r.op_id, ciphertext: r.ciphertext })),
        cursor: results.length ? results[results.length - 1]!.seq : after
      });
    }

    return json({ error: "not found" }, 404);
  }
};
