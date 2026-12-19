// Optional cloud sync: append-only operation log, end-to-end encrypted,
// relayed by a Cloudflare Worker + D1 that only ever sees ciphertext.
//
// Money-safety rules (see docs/SYNC.md):
// - Never sync whole AppState, never last-write-wins a money record.
// - Derived kul/diye/katauti/baqi are never synced; every device
//   recalculates them from records with computeBill.
// - Distinct walay/days/money union. Concurrent edits to the same
//   record are preserved as a visible conflict; the provisional winner
//   is deterministic so all devices show the same provisional bill.
// - Deletes are tombstone ops. Demo data never syncs. JSON backup
//   stays independent of the server.
import type { AppState, DayEntry, MoneyEntry, Wala } from "../domain/types";
import { validateState } from "../domain/validate";

export type SyncOpKind = "genesis" | "wala" | "day" | "money" | "moneyVoid" | "settings";

/** Specific failure kinds so the UI never blames "internet" for a
 *  demo block, a wrong code, a missing relay or bad data. */
export type SyncErrorKind = "demo" | "offline" | "relayMissing" | "pairingMismatch" | "badCode" | "server" | "invalidData" | "unknown";

export class SyncError extends Error {
  constructor(
    public kind: SyncErrorKind,
    message: string,
    public status?: number
  ) {
    super(message);
    this.name = "SyncError";
  }
}

export function syncErrorKind(e: unknown): SyncErrorKind {
  if (e instanceof SyncError) return e.kind;
  if (e instanceof TypeError) return "offline"; // fetch network failure
  return "unknown";
}

function httpError(step: string, status: number): SyncError {
  if (status === 404) return new SyncError("relayMissing", `Sync relay nahi mila (${step} ${status})`, status);
  if (status === 401 || status === 403 || status === 409)
    return new SyncError("pairingMismatch", `Pairing code is household se match nahi karta (${step} ${status})`, status);
  return new SyncError("server", `Sync server ne jawab diya: ${step} ${status}`, status);
}

export interface SyncOp {
  id: string;
  deviceId: string;
  /** Hybrid logical clock: [wall ms, counter]. Wrong phone clocks
   *  never decide money alone; deviceId + id break ties. */
  hlc: [number, number];
  /** Op ids this device had seen when the op was created (heads). */
  parents: string[];
  kind: SyncOpKind;
  /** Record identity: genesis | wala:<id> | day:<walaId>|<date> | money:<id> */
  key: string;
  payload: unknown;
}

export interface SyncConflict {
  key: string;
  /** All concurrent heads, preserved. Nothing is dropped. */
  ops: SyncOp[];
  /** Deterministic provisional winner shown until the household resolves it. */
  provisional: SyncOp;
}

export interface Materialized {
  walay: Wala[];
  entries: DayEntry[];
  money: MoneyEntry[];
  householdName?: string;
  billingStartDay?: number;
  conflicts: SyncConflict[];
  /** True while any conflict is unresolved: bill must be labelled provisional. */
  provisional: boolean;
}

const cmpOp = (a: SyncOp, b: SyncOp): number =>
  a.hlc[0] - b.hlc[0] || a.hlc[1] - b.hlc[1] || a.deviceId.localeCompare(b.deviceId) || a.id.localeCompare(b.id);

const payloadJson = (op: SyncOp): string => JSON.stringify(op.payload) ?? "null";

/** Union two logs by op id. Idempotent: re-merging the same ops is a no-op. */
export function mergeOps(local: SyncOp[], remote: SyncOp[]): SyncOp[] {
  const byId = new Map<string, SyncOp>();
  for (const op of [...local, ...remote]) if (!byId.has(op.id)) byId.set(op.id, op);
  return [...byId.values()].sort(cmpOp);
}

/** Heads per record key: ops no later same-key op descends from. */
function headsByKey(ops: SyncOp[]): Map<string, SyncOp[]> {
  const superseded = new Set<string>();
  const byId = new Map(ops.map((o) => [o.id, o]));
  for (const op of ops) {
    // Walk ancestors; a same-key ancestor is superseded by this op.
    const stack = [...op.parents];
    const seen = new Set<string>();
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      const parent = byId.get(id);
      if (!parent) continue;
      if (parent.key === op.key) superseded.add(parent.id);
      stack.push(...parent.parents);
    }
  }
  const heads = new Map<string, SyncOp[]>();
  for (const op of ops) {
    if (superseded.has(op.id)) continue;
    const list = heads.get(op.key) ?? [];
    list.push(op);
    heads.set(op.key, list);
  }
  return heads;
}

export function findConflicts(ops: SyncOp[]): SyncConflict[] {
  const conflicts: SyncConflict[] = [];
  for (const [key, heads] of headsByKey(ops)) {
    const distinct = new Map(heads.map((h) => [payloadJson(h), h]));
    if (distinct.size > 1) {
      const sorted = [...heads].sort(cmpOp);
      conflicts.push({ key, ops: sorted, provisional: sorted[sorted.length - 1]! });
    }
  }
  return conflicts.sort((a, b) => a.key.localeCompare(b.key));
}

/** Rebuild records from the log. Baqi is NOT in here on purpose. */
export function materialize(ops: SyncOp[]): Materialized {
  const conflicts = findConflicts(ops);
  const winners = new Map<string, SyncOp>();
  for (const [key, heads] of headsByKey(ops)) {
    winners.set(key, [...heads].sort(cmpOp)[heads.length - 1]!);
  }
  const walay = new Map<string, Wala>();
  const entries = new Map<string, DayEntry>();
  const money = new Map<string, MoneyEntry>();
  let householdName: string | undefined;
  let billingStartDay: number | undefined;

  const genesis = winners.get("genesis");
  if (genesis) {
    const g = genesis.payload as {
      walay: Wala[];
      entries: DayEntry[];
      money: MoneyEntry[];
      householdName?: string;
      billingStartDay?: number;
    };
    for (const w of g.walay) walay.set(w.id, w);
    for (const e of g.entries) entries.set(`${e.walaId}|${e.date}`, e);
    for (const m of g.money) money.set(m.id, m);
    householdName = g.householdName;
    billingStartDay = g.billingStartDay;
  }
  // Apply record winners in clock order so voids land after adds.
  for (const op of [...winners.values()].sort(cmpOp)) {
    if (op.kind === "settings") {
      const v = op.payload as { householdName?: string; billingStartDay?: number };
      householdName = v.householdName;
      billingStartDay = v.billingStartDay;
    } else if (op.kind === "wala") {
      const w = op.payload as Wala | null;
      if (w) walay.set(w.id, w);
      else walay.delete(op.key.slice(5));
    } else if (op.kind === "day") {
      const e = op.payload as DayEntry | null;
      const id = op.key.slice(4);
      if (e) entries.set(id, e);
      else entries.delete(id);
    } else if (op.kind === "money") {
      const m = op.payload as MoneyEntry;
      money.set(m.id, m);
    } else if (op.kind === "moneyVoid") {
      money.delete((op.payload as { id: string }).id);
    }
  }
  return {
    walay: [...walay.values()].sort((a, b) => a.sortOrder - b.sortOrder),
    entries: [...entries.values()],
    money: [...money.values()],
    ...(householdName ? { householdName } : {}),
    ...(billingStartDay && billingStartDay > 1 ? { billingStartDay } : {}),
    conflicts,
    provisional: conflicts.length > 0
  };
}

/** Same wala/date/amount/kind, different ids: keep both, warn. They may
 *  be two real payments; auto-deduping money is never safe. */
export function possibleDuplicateMoney(money: MoneyEntry[]): MoneyEntry[][] {
  const groups = new Map<string, MoneyEntry[]>();
  for (const m of money) {
    const k = `${m.walaId}|${m.date}|${m.amountPaisa}|${m.kind}|${m.appliesToMonth}`;
    groups.set(k, [...(groups.get(k) ?? []), m]);
  }
  return [...groups.values()].filter((g) => g.length > 1);
}

let opCounter = 0;
export function makeOp(
  deviceId: string,
  hlc: [number, number],
  parents: string[],
  kind: SyncOpKind,
  key: string,
  payload: unknown
): SyncOp {
  opCounter += 1;
  const rand = Math.random().toString(36).slice(2, 10);
  return { id: `${deviceId}:${hlc[0]}:${hlc[1]}:${opCounter}:${rand}`, deviceId, hlc, parents, kind, key, payload };
}

/** Genesis snapshot from existing local real data (opt-in migration).
 *  Demo state is refused here and everywhere else in this module. */
export function genesisOp(state: AppState, deviceId: string, hlc: [number, number]): SyncOp {
  if (state.demoMode) throw new SyncError("demo", "Demo hisaab sync nahi hota; personal hisaab mein sync on karein");
  return makeOp(deviceId, hlc, [], "genesis", "genesis", {
    walay: state.walay,
    entries: state.entries,
    money: state.money,
    ...(state.householdName ? { householdName: state.householdName } : {}),
    ...(state.billingStartDay ? { billingStartDay: state.billingStartDay } : {})
  });
}

/** Diff two real states into record ops. Language/hide-amounts/onboarding
 *  are per-device and deliberately not synced. */
export function diffToOps(
  prev: AppState,
  next: AppState,
  deviceId: string,
  hlc: [number, number],
  parents: string[] | ((key: string) => string[])
): SyncOp[] {
  const parentsFor = (key: string): string[] => (typeof parents === "function" ? parents(key) : parents);
  if (prev.demoMode || next.demoMode) throw new SyncError("demo", "Demo hisaab sync nahi hota; personal hisaab mein sync on karein");
  const ops: SyncOp[] = [];
  const tick = (): [number, number] => [hlc[0], hlc[1] + ops.length];
  const prevWalay = new Map(prev.walay.map((w) => [w.id, JSON.stringify(w)]));
  for (const w of next.walay) {
    if (prevWalay.get(w.id) !== JSON.stringify(w))
      ops.push(makeOp(deviceId, tick(), parentsFor(`wala:${w.id}`), "wala", `wala:${w.id}`, w));
  }
  const dayId = (e: DayEntry) => `${e.walaId}|${e.date}`;
  const prevDays = new Map(prev.entries.map((e) => [dayId(e), JSON.stringify(e)]));
  const nextDays = new Map(next.entries.map((e) => [dayId(e), e]));
  for (const [id, e] of nextDays) {
    if (prevDays.get(id) !== JSON.stringify(e)) ops.push(makeOp(deviceId, tick(), parentsFor(`day:${id}`), "day", `day:${id}`, e));
  }
  for (const id of prevDays.keys()) {
    if (!nextDays.has(id)) ops.push(makeOp(deviceId, tick(), parentsFor(`day:${id}`), "day", `day:${id}`, null));
  }
  const prevMoney = new Map(prev.money.map((m) => [m.id, JSON.stringify(m)]));
  const nextMoney = new Map(next.money.map((m) => [m.id, m]));
  for (const [id, m] of nextMoney) {
    if (prevMoney.get(id) !== JSON.stringify(m)) ops.push(makeOp(deviceId, tick(), parentsFor(`money:${id}`), "money", `money:${id}`, m));
  }
  for (const id of prevMoney.keys()) {
    if (!nextMoney.has(id)) ops.push(makeOp(deviceId, tick(), parentsFor(`money:${id}`), "moneyVoid", `money:${id}`, { id }));
  }
  const nextWalaIds = new Set(next.walay.map((w) => w.id));
  for (const id of prevWalay.keys()) {
    if (!nextWalaIds.has(id)) ops.push(makeOp(deviceId, tick(), parentsFor(`wala:${id}`), "wala", `wala:${id}`, null));
  }
  if (prev.householdName !== next.householdName || prev.billingStartDay !== next.billingStartDay) {
    ops.push(
      makeOp(deviceId, tick(), parentsFor("settings"), "settings", "settings", {
        ...(next.householdName ? { householdName: next.householdName } : {}),
        ...(next.billingStartDay ? { billingStartDay: next.billingStartDay } : {})
      })
    );
  }
  return ops;
}

/** First opt-in: record-by-record ops, never one giant genesis blob
 *  (a big hisaab would exceed the relay per-op ciphertext cap and
 *  could not push at all). Genesis stays readable for old logs. */
export function initialOps(state: AppState, deviceId: string, hlc: [number, number]): SyncOp[] {
  if (state.demoMode) throw new SyncError("demo", "Demo hisaab sync nahi hota; personal hisaab mein sync on karein");
  const { householdName: _hn, billingStartDay: _bsd, ...rest } = state;
  const empty: AppState = { ...rest, walay: [], entries: [], money: [] };
  return diffToOps(empty, state, deviceId, hlc, []);
}

/** Household picks one preserved version. The resolution op descends
 *  from every conflict head, so all devices converge on the choice
 *  and the losing version stays in the log, never deleted. */
export function resolveConflictOp(conflict: SyncConflict, chosen: SyncOp, deviceId: string, hlc: [number, number]): SyncOp {
  if (!conflict.ops.some((o) => o.id === chosen.id)) throw new Error("Chosen version is not in this conflict");
  return makeOp(
    deviceId,
    hlc,
    conflict.ops.map((o) => o.id),
    chosen.kind,
    chosen.key,
    chosen.payload
  );
}

/** Apply materialized records onto local state, keeping per-device
 *  fields. Remote records are validated as a whole state first: a
 *  corrupt or hostile op set can never overwrite local hisaab. */
export function applyMaterialized(current: AppState, m: Materialized, today?: string): AppState {
  if (current.demoMode) throw new SyncError("demo", "Demo hisaab sync nahi hota; personal hisaab mein sync on karein");
  const { householdName: _hn, billingStartDay: _bsd, ...rest } = current;
  const candidate: AppState = {
    ...rest,
    walay: m.walay,
    entries: m.entries,
    money: m.money,
    ...(m.householdName ? { householdName: m.householdName } : {}),
    ...(m.billingStartDay && m.billingStartDay > 1 ? { billingStartDay: m.billingStartDay } : {})
  };
  // No `today` here: a device a day ahead (timezone/clock skew) must
  // not poison sync forever. Bills already exclude future days/cash.
  void today;
  const v = validateState(JSON.parse(JSON.stringify(candidate)) as unknown);
  if (!v.ok) throw new SyncError("invalidData", "Sync data sahi nahi, local hisaab mehfooz hai");
  return { ...v.state, lang: current.lang, hideAmounts: current.hideAmounts, onboarded: current.onboarded, demoMode: false };
}

const OP_KINDS = new Set(["genesis", "wala", "day", "money", "moneyVoid", "settings"]);
export function isSyncOp(v: unknown): v is SyncOp {
  if (typeof v !== "object" || v === null) return false;
  const o = v as Record<string, unknown>;
  return (
    typeof o.id === "string" &&
    o.id.length > 0 &&
    o.id.length <= 200 &&
    typeof o.deviceId === "string" &&
    o.deviceId.length > 0 &&
    o.deviceId.length <= 100 &&
    Array.isArray(o.hlc) &&
    o.hlc.length === 2 &&
    o.hlc.every((n) => Number.isFinite(n)) &&
    Array.isArray(o.parents) &&
    o.parents.length <= 1000 &&
    o.parents.every((x) => typeof x === "string") &&
    typeof o.kind === "string" &&
    OP_KINDS.has(o.kind) &&
    typeof o.key === "string" &&
    o.key.length > 0 &&
    o.key.length <= 200 &&
    "payload" in o
  );
}

// ---- End-to-end encryption (WebCrypto, no dependency) ----

const b64 = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replaceAll("=", "");
const unb64 = (s: string): Uint8Array => Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

export interface HouseholdKeys {
  /** Pairing secret shown once as QR/code on the first device. Never sent. */
  pairingCode: string;
  householdId: string;
  /** Bearer token for the relay, derived under a separate label. The
   *  relay stores only SHA-256 of this; it cannot decrypt ops. */
  authToken: string;
}

async function hkdf(master: Uint8Array, label: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", master as BufferSource, "HKDF", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: new Uint8Array(0), info: new TextEncoder().encode(label) },
    key,
    256
  );
  return new Uint8Array(bits);
}

export async function keysFromPairingCode(pairingCode: string): Promise<HouseholdKeys> {
  let master: Uint8Array;
  try {
    master = unb64(pairingCode.trim());
  } catch {
    throw new SyncError("badCode", "Pairing code galat hai");
  }
  if (master.length !== 32) throw new SyncError("badCode", "Pairing code galat hai");
  const [household, auth] = await Promise.all([hkdf(master, "mw-household-id"), hkdf(master, "mw-relay-auth")]);
  return { pairingCode, householdId: b64(household.slice(0, 16)), authToken: b64(auth) };
}

export async function generateHouseholdKeys(): Promise<HouseholdKeys> {
  return keysFromPairingCode(b64(crypto.getRandomValues(new Uint8Array(32))));
}

async function aesKey(pairingCode: string): Promise<CryptoKey> {
  const raw = await hkdf(unb64(pairingCode), "mw-ops-aes-gcm");
  return crypto.subtle.importKey("raw", raw as BufferSource, "AES-GCM", false, ["encrypt", "decrypt"]);
}

export interface WireOp {
  id: string;
  ciphertext: string;
}

export async function encryptOp(op: SyncOp, keys: HouseholdKeys): Promise<WireOp> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const aad = new TextEncoder().encode(`${keys.householdId}:${op.id}`);
  const ct = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv: iv as BufferSource, additionalData: aad as BufferSource },
    await aesKey(keys.pairingCode),
    new TextEncoder().encode(JSON.stringify(op)) as BufferSource
  );
  const packed = new Uint8Array(iv.length + ct.byteLength);
  packed.set(iv);
  packed.set(new Uint8Array(ct), iv.length);
  return { id: op.id, ciphertext: b64(packed) };
}

export async function decryptOp(wire: WireOp, keys: HouseholdKeys): Promise<SyncOp> {
  const packed = unb64(wire.ciphertext);
  const aad = new TextEncoder().encode(`${keys.householdId}:${wire.id}`);
  const pt = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: packed.slice(0, 12) as BufferSource, additionalData: aad as BufferSource },
    await aesKey(keys.pairingCode),
    packed.slice(12) as BufferSource
  );
  const op = JSON.parse(new TextDecoder().decode(pt)) as SyncOp;
  if (op.id !== wire.id) throw new SyncError("invalidData", "Sync op id mismatch");
  return op;
}

// ---- Offline outbox + relay client ----

export interface SyncStorage {
  get(key: string): string | null;
  set(key: string, value: string): void;
}

export interface RelayConfig {
  baseUrl: string;
  keys: HouseholdKeys;
}

type FetchFn = (url: string, init?: RequestInit) => Promise<Response>;

/** Local-first client. Enqueue works offline; syncNow is the only
 *  network step and is safe to retry (op ids are idempotency keys). */
export class SyncClient {
  private logKey = "mw-sync-log";
  private outboxKey = "mw-sync-outbox";
  private cursorKey = "mw-sync-cursor";

  constructor(
    private storage: SyncStorage,
    private config: RelayConfig | null,
    private demoMode: boolean
  ) {}

  log(): SyncOp[] {
    return JSON.parse(this.storage.get(this.logKey) ?? "[]") as SyncOp[];
  }
  pending(): SyncOp[] {
    return JSON.parse(this.storage.get(this.outboxKey) ?? "[]") as SyncOp[];
  }
  /** Heads for one record key (plus genesis/settings): parenting a
   *  diff on every head let an unrelated edit silently supersede a
   *  conflicted record's other version. */
  heads(key?: string): string[] {
    const ops = this.log();
    const referenced = new Set(ops.flatMap((o) => o.parents));
    return ops
      .filter((o) => !referenced.has(o.id))
      .filter((o) => !key || o.key === key || o.key === "genesis" || o.key === "settings")
      .map((o) => o.id);
  }

  enqueue(ops: SyncOp[]): void {
    if (this.demoMode) throw new SyncError("demo", "Demo hisaab sync nahi hota; personal hisaab mein sync on karein");
    if (!ops.length) return;
    this.storage.set(this.logKey, JSON.stringify(mergeOps(this.log(), ops)));
    this.storage.set(this.outboxKey, JSON.stringify(mergeOps(this.pending(), ops)));
  }

  /** Forget local sync state (pairing/log/outbox/cursor live in the
   *  hook's config key). Local hisaab itself is never touched. */
  clearLocal(): void {
    this.storage.set(this.logKey, "[]");
    this.storage.set(this.outboxKey, "[]");
    this.storage.set(this.cursorKey, "0");
  }

  async deleteServerCopy(fetchFn: FetchFn = fetch): Promise<void> {
    if (this.demoMode) throw new SyncError("demo", "Demo hisaab sync nahi hota; personal hisaab mein sync on karein");
    if (!this.config) throw new SyncError("unknown", "Sync band hai");
    const { baseUrl, keys } = this.config;
    const res = await fetchFn(`${baseUrl}/v1/household`, {
      method: "DELETE",
      headers: { authorization: `Bearer ${keys.authToken}`, "content-type": "application/json" },
      body: JSON.stringify({ householdId: keys.householdId })
    });
    if (!res.ok) throw httpError("delete", res.status);
    this.clearLocal();
  }

  async syncNow(
    fetchFn: FetchFn = fetch,
    opts: { register?: boolean } = {}
  ): Promise<{ pushed: number; pulled: number; conflicts: SyncConflict[] }> {
    if (this.demoMode) throw new SyncError("demo", "Demo hisaab sync nahi hota; personal hisaab mein sync on karein");
    if (!this.config) throw new SyncError("unknown", "Sync band hai");
    const { baseUrl, keys } = this.config;
    const headers = { authorization: `Bearer ${keys.authToken}`, "content-type": "application/json" };

    // First push must register the household (idempotent). Without
    // this the relay correctly refuses ops for an unknown household.
    if (opts.register === false) {
      // Join path: prove the household exists before pushing anything.
      // A typo'd code must fail here, never create a new household.
      const probe = await fetchFn(`${baseUrl}/v1/ops?householdId=${encodeURIComponent(keys.householdId)}&after=0`, { headers });
      if (!probe.ok) throw httpError("join", probe.status);
    }
    const reg = await fetchFn(`${baseUrl}/v1/households`, {
      method: "POST",
      headers,
      body: JSON.stringify({ householdId: keys.householdId, authToken: keys.authToken })
    });
    if (!reg.ok) throw httpError("register", reg.status);

    // Push in relay-sized chunks; only confirmed chunks leave the
    // outbox, so a mid-push failure retries exactly what remains.
    let pushed = 0;
    for (;;) {
      const pending = this.pending();
      if (!pending.length) break;
      const chunk = pending.slice(0, 100);
      const wire = await Promise.all(chunk.map((op) => encryptOp(op, keys)));
      const res = await fetchFn(`${baseUrl}/v1/ops`, {
        method: "POST",
        headers,
        body: JSON.stringify({ householdId: keys.householdId, ops: wire })
      });
      if (!res.ok) throw httpError("push", res.status);
      pushed += chunk.length;
      const done = new Set(chunk.map((o) => o.id));
      this.storage.set(this.outboxKey, JSON.stringify(this.pending().filter((o) => !done.has(o.id))));
    }

    // Pull every page. Cursor advances only after the merged log is
    // persisted, so a crash mid-pull re-pulls instead of skipping.
    let pulled = 0;
    for (;;) {
      const cursor = Number(this.storage.get(this.cursorKey) ?? "0");
      const res = await fetchFn(`${baseUrl}/v1/ops?householdId=${encodeURIComponent(keys.householdId)}&after=${cursor}`, { headers });
      if (!res.ok) throw httpError("pull", res.status);
      const body = (await res.json()) as { ops: WireOp[]; cursor: number; hasMore?: boolean };
      let remote: SyncOp[];
      try {
        remote = await Promise.all(body.ops.map((w) => decryptOp(w, keys)));
      } catch (e) {
        if (e instanceof SyncError) throw e;
        throw new SyncError("badCode", "Pairing code se server wali copy khul nahi rahi");
      }
      for (const op of remote) if (!isSyncOp(op)) throw new SyncError("invalidData", "Sync op sahi nahi, local hisaab mehfooz hai");
      const merged = mergeOps(this.log(), remote);
      this.storage.set(this.logKey, JSON.stringify(merged));
      this.storage.set(this.cursorKey, String(body.cursor));
      pulled += remote.length;
      if (!body.hasMore || body.ops.length === 0) break;
    }
    return { pushed, pulled, conflicts: findConflicts(this.log()) };
  }
}
