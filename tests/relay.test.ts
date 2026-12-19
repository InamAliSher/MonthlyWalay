import { readFileSync } from "node:fs";
import { DatabaseSync, type SQLInputValue } from "node:sqlite";
import { describe, expect, it } from "vitest";
import { onRequest } from "../functions/api/sync/[[path]]";
import { handleRelay, MAX_CIPHERTEXT_CHARS, MAX_OPS_PER_PUSH, MAX_PAGE, type RelayDb, type RelayStatement } from "../worker/relay";
import worker from "../worker/sync-worker";

// Fake D1 backed by real SQLite, running the shipped schema.sql, so
// INSERT OR IGNORE, UNIQUE, CHECK and cursor ordering are genuinely
// exercised rather than mocked.
class FakeStatement implements RelayStatement {
  private values: unknown[] = [];
  constructor(
    private db: DatabaseSync,
    private sql: string
  ) {}
  bind(...values: unknown[]): RelayStatement {
    const next = new FakeStatement(this.db, this.sql);
    next.values = values;
    return next;
  }
  async run(): Promise<{ meta: { changes: number } }> {
    const result = this.db.prepare(this.sql).run(...(this.values as SQLInputValue[]));
    return { meta: { changes: Number(result.changes) } };
  }
  async first<T>(): Promise<T | null> {
    return (this.db.prepare(this.sql).get(...(this.values as SQLInputValue[])) ?? null) as T | null;
  }
  async all<T>(): Promise<{ results: T[] }> {
    return { results: this.db.prepare(this.sql).all(...(this.values as SQLInputValue[])) as T[] };
  }
}

class FakeD1 implements RelayDb {
  readonly db = new DatabaseSync(":memory:");
  constructor() {
    this.db.exec("PRAGMA foreign_keys = ON");
    this.db.exec(readFileSync(new URL("../worker/schema.sql", import.meta.url), "utf8"));
  }
  prepare(sql: string): RelayStatement {
    return new FakeStatement(this.db, sql);
  }
  async batch(statements: RelayStatement[]): Promise<unknown[]> {
    this.db.exec("BEGIN");
    try {
      const results: unknown[] = [];
      for (const statement of statements) results.push(await statement.run());
      this.db.exec("COMMIT");
      return results;
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }
  count(table: "households" | "ops"): number {
    return Number((this.db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n);
  }
}

// Real client shapes: householdId base64url(16B)=22, token base64url(32B)=43.
const HH_A = "a".repeat(22);
const HH_B = "b".repeat(22);
const TOKEN_A = "t".repeat(43);
const TOKEN_B = "u".repeat(43);
const BASE = "https://monthly-walay.pages.dev/api/sync";

const op = (n: number) => ({
  id: `device1:1700000000000:0:${n}:rand${n}`,
  ciphertext: `${String(n).padStart(4, "0")}${"x".repeat(60)}`
});

function setup() {
  const fake = new FakeD1();
  const env = { DB: fake as RelayDb };
  const call = (path: string, init: RequestInit = {}) => handleRelay(new Request(`${BASE}${path}`, init), env, "/api/sync");
  const jsonInit = (method: string, body: unknown, token?: string): RequestInit => ({
    method,
    headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body)
  });
  const create = (householdId = HH_A, authToken = TOKEN_A) => call("/v1/households", jsonInit("POST", { householdId, authToken }));
  const push = (ops: unknown[], householdId = HH_A, token: string = TOKEN_A) =>
    call("/v1/ops", jsonInit("POST", { householdId, ops }, token));
  const pull = (householdId = HH_A, token: string = TOKEN_A, after = 0, limit?: number) =>
    call(`/v1/ops?householdId=${householdId}&after=${after}${limit === undefined ? "" : `&limit=${limit}`}`, {
      headers: { authorization: `Bearer ${token}` }
    });
  return { fake, env, call, jsonInit, create, push, pull };
}

describe("relay households", () => {
  it("creates idempotently, refuses a different token, stores only the hash", async () => {
    const { fake, create } = setup();
    expect((await create()).status).toBe(201);
    const again = await create();
    expect(again.status).toBe(200);
    expect(await again.json()).toEqual({ ok: true });
    expect((await create(HH_A, TOKEN_B)).status).toBe(409);
    expect(fake.count("households")).toBe(1);
    const row = fake.db.prepare("SELECT auth_hash FROM households WHERE id = ?").get(HH_A) as { auth_hash: string };
    expect(row.auth_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(row.auth_hash).not.toBe(TOKEN_A);
  });

  it("rejects malformed household ids and tokens", async () => {
    const { create } = setup();
    expect((await create("short")).status).toBe(400);
    expect((await create("has space in it......")).status).toBe(400);
    expect((await create("slash/not-allowed-here")).status).toBe(400);
    expect((await create(HH_A, "too-short")).status).toBe(400);
    expect((await create(HH_A, `${"t".repeat(42)}+`)).status).toBe(400);
  });
});

describe("relay auth isolation", () => {
  it("another household's token cannot pull, push or delete", async () => {
    const { call, create, push, pull, jsonInit } = setup();
    await create(HH_A, TOKEN_A);
    await create(HH_B, TOKEN_B);
    expect((await push([op(1)], HH_A, TOKEN_A)).status).toBe(200);

    expect((await pull(HH_A, TOKEN_B)).status).toBe(401);
    expect((await push([op(2)], HH_A, TOKEN_B)).status).toBe(401);
    expect((await call("/v1/household", jsonInit("DELETE", { householdId: HH_A }, TOKEN_B))).status).toBe(401);
    // Missing, malformed and unknown-household auth all look the same.
    expect((await call(`/v1/ops?householdId=${HH_A}`)).status).toBe(401);
    expect((await call(`/v1/ops?householdId=${HH_A}`, { headers: { authorization: TOKEN_A } })).status).toBe(401);
    expect((await pull("c".repeat(22), TOKEN_A)).status).toBe(401);

    const mine = await (await pull(HH_A, TOKEN_A)).json();
    expect(mine.ops).toEqual([op(1)]);
    const theirs = await (await pull(HH_B, TOKEN_B)).json();
    expect(theirs.ops).toEqual([]);
  });
});

describe("relay ops push/pull", () => {
  it("push is idempotent across retries and duplicates in one batch", async () => {
    const { fake, create, push, pull } = setup();
    await create();
    const batch = [op(1), op(2), op(2)];
    const first = await push(batch);
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true, accepted: 3 });
    expect((await push(batch)).status).toBe(200);
    expect((await push([op(1), op(3)])).status).toBe(200);
    expect(fake.count("ops")).toBe(3);
    const pulled = await (await pull()).json();
    expect(pulled.ops).toEqual([op(1), op(2), op(3)]);
    expect(pulled.hasMore).toBe(false);
  });

  it("paginates with cursor and hasMore, page capped at 500", async () => {
    const { create, push, pull } = setup();
    await create();
    for (let start = 1; start <= MAX_PAGE + 1; start += MAX_OPS_PER_PUSH) {
      const batch = Array.from({ length: Math.min(MAX_OPS_PER_PUSH, MAX_PAGE + 2 - start) }, (_, i) => op(start + i));
      expect((await push(batch)).status).toBe(200);
    }
    const page1 = await (await pull()).json();
    expect(page1.ops).toHaveLength(MAX_PAGE);
    expect(page1.hasMore).toBe(true);
    const page2 = await (await pull(HH_A, TOKEN_A, page1.cursor)).json();
    expect(page2.ops).toEqual([op(MAX_PAGE + 1)]);
    expect(page2.hasMore).toBe(false);
    expect(page2.cursor).toBeGreaterThan(page1.cursor);

    // Explicit small pages and an over-large limit clamp.
    const small = await (await pull(HH_A, TOKEN_A, 0, 2)).json();
    expect(small.ops).toEqual([op(1), op(2)]);
    expect(small.hasMore).toBe(true);
    const clamped = await (await pull(HH_A, TOKEN_A, 0, 99999)).json();
    expect(clamped.ops).toHaveLength(MAX_PAGE);

    // Past the end: empty page, cursor unchanged.
    const end = await (await pull(HH_A, TOKEN_A, page2.cursor)).json();
    expect(end).toEqual({ ops: [], cursor: page2.cursor, hasMore: false });
  });

  it("validates ops, batch size and cursor", async () => {
    const { call, create, push } = setup();
    await create();
    expect((await push(Array.from({ length: MAX_OPS_PER_PUSH + 1 }, (_, i) => op(i + 1)))).status).toBe(413);
    expect((await push([{ id: "bad/id:1:2:3:x", ciphertext: op(1).ciphertext }])).status).toBe(400);
    expect((await push([{ id: op(1).id, ciphertext: "not+base64url/==" }])).status).toBe(400);
    expect((await push([{ id: op(1).id, ciphertext: "short" }])).status).toBe(400);
    expect((await push([{ id: op(1).id, ciphertext: "x".repeat(MAX_CIPHERTEXT_CHARS + 1) }])).status).toBe(400);
    expect((await push("nope" as unknown as unknown[])).status).toBe(400);
    expect((await call(`/v1/ops?householdId=${HH_A}&after=-1`, { headers: { authorization: `Bearer ${TOKEN_A}` } })).status).toBe(400);
    expect((await call(`/v1/ops?householdId=${HH_A}&after=abc`, { headers: { authorization: `Bearer ${TOKEN_A}` } })).status).toBe(400);
    expect((await call(`/v1/ops?householdId=${HH_A}&limit=0`, { headers: { authorization: `Bearer ${TOKEN_A}` } })).status).toBe(400);
  });
});

describe("relay delete", () => {
  it("deletes ops and household; recreate starts empty; repeat delete is 401", async () => {
    const { fake, call, create, push, pull, jsonInit } = setup();
    await create();
    await push([op(1), op(2)]);
    const del = () => call("/v1/household", jsonInit("DELETE", { householdId: HH_A }, TOKEN_A));
    expect((await del()).status).toBe(200);
    expect(fake.count("ops")).toBe(0);
    expect(fake.count("households")).toBe(0);
    expect((await pull()).status).toBe(401);
    expect((await del()).status).toBe(401);

    expect((await create()).status).toBe(201);
    expect((await (await pull()).json()).ops).toEqual([]);
  });

  it("works when D1 batch is unavailable (sequential fallback)", async () => {
    const fake = new FakeD1();
    const env = { DB: { prepare: (sql: string) => fake.prepare(sql) } as RelayDb };
    const call = (path: string, init: RequestInit) => handleRelay(new Request(`${BASE}${path}`, init), env, "/api/sync");
    const headers = { "content-type": "application/json", authorization: `Bearer ${TOKEN_A}` };
    await call("/v1/households", { method: "POST", headers, body: JSON.stringify({ householdId: HH_A, authToken: TOKEN_A }) });
    const pushed = await call("/v1/ops", {
      method: "POST",
      headers,
      body: JSON.stringify({ householdId: HH_A, ops: [op(1), op(2)] })
    });
    expect(pushed.status).toBe(200);
    const deleted = await call("/v1/household", { method: "DELETE", headers, body: JSON.stringify({ householdId: HH_A }) });
    expect(deleted.status).toBe(200);
    expect(fake.count("ops")).toBe(0);
    expect(fake.count("households")).toBe(0);
  });
});

describe("relay routing and headers", () => {
  it("404 unknown path, 405 wrong method with Allow, trailing slash ok", async () => {
    const { call, create } = setup();
    await create();
    expect((await call("/v1/nope")).status).toBe(404);
    expect((await call("/v2/ops")).status).toBe(404);
    const wrong = await call("/v1/households", { method: "GET" });
    expect(wrong.status).toBe(405);
    expect(wrong.headers.get("allow")).toBe("POST");
    const wrongOps = await call("/v1/ops", { method: "DELETE" });
    expect(wrongOps.status).toBe(405);
    expect(wrongOps.headers.get("allow")).toBe("POST, GET");
    const slash = await call(`/v1/ops/?householdId=${HH_A}`, { headers: { authorization: `Bearer ${TOKEN_A}` } });
    expect(slash.status).toBe(200);
  });

  it("every response is no-store JSON with nosniff; bad JSON is 400", async () => {
    const { call, create } = setup();
    const created = await create();
    for (const res of [created, await call("/v1/nope")]) {
      expect(res.headers.get("cache-control")).toBe("no-store");
      expect(res.headers.get("x-content-type-options")).toBe("nosniff");
      expect(res.headers.get("content-type")).toContain("application/json");
    }
    const bad = await call("/v1/households", { method: "POST", headers: { "content-type": "application/json" }, body: "{nope" });
    expect(bad.status).toBe(400);
  });

  it("missing D1 binding is a clean 500, not a throw", async () => {
    const res = await handleRelay(new Request(`${BASE}/v1/ops?householdId=${HH_A}`), {} as never, "/api/sync");
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "relay_not_configured" });
  });
});

describe("relay entry points share one handler", () => {
  it("Pages Function creates, standalone Worker pushes and pulls", async () => {
    const fake = new FakeD1();
    const env = { DB: fake as RelayDb };
    const created = await onRequest({
      request: new Request(`${BASE}/v1/households`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ householdId: HH_A, authToken: TOKEN_A })
      }),
      env
    });
    expect(created.status).toBe(201);

    const headers = { "content-type": "application/json", authorization: `Bearer ${TOKEN_A}` };
    const pushed = await worker.fetch(
      new Request("https://relay.example/v1/ops", {
        method: "POST",
        headers,
        body: JSON.stringify({ householdId: HH_A, ops: [op(1)] })
      }),
      env
    );
    expect(pushed.status).toBe(200);
    const pulled = await worker.fetch(new Request(`https://relay.example/v1/ops?householdId=${HH_A}&after=0`, { headers }), env);
    expect((await pulled.json()).ops).toEqual([op(1)]);
  });
});

describe("relay schema constraints", () => {
  it("schema itself rejects bad hashes, bad ciphertext and orphan ops", () => {
    const fake = new FakeD1();
    expect(() =>
      fake.db.prepare("INSERT INTO households (id, auth_hash, created_at) VALUES (?, ?, ?)").run(HH_A, "not-a-hash", "2026-12-19")
    ).toThrow();
    fake.db.prepare("INSERT INTO households (id, auth_hash, created_at) VALUES (?, ?, ?)").run(HH_A, "a".repeat(64), "2026-12-19");
    expect(() =>
      fake.db.prepare("INSERT INTO ops (household_id, op_id, ciphertext) VALUES (?, ?, ?)").run(HH_A, op(1).id, "bad+chars/==")
    ).toThrow();
    expect(() =>
      fake.db.prepare("INSERT INTO ops (household_id, op_id, ciphertext) VALUES (?, ?, ?)").run(HH_B, op(1).id, op(1).ciphertext)
    ).toThrow();
  });
});
