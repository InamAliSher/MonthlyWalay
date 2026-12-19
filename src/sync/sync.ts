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

export type SyncOpKind = "genesis" | "wala" | "day" | "money" | "moneyVoid";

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

  const genesis = winners.get("genesis");
  if (genesis) {
    const g = genesis.payload as { walay: Wala[]; entries: DayEntry[]; money: MoneyEntry[]; householdName?: string };
    for (const w of g.walay) walay.set(w.id, w);
    for (const e of g.entries) entries.set(`${e.walaId}|${e.date}`, e);
    for (const m of g.money) money.set(m.id, m);
    householdName = g.householdName;
  }
  // Apply record winners in clock order so voids land after adds.
  for (const op of [...winners.values()].sort(cmpOp)) {
    if (op.kind === "wala") {
      const w = op.payload as Wala;
      walay.set(w.id, w);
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
  if (state.demoMode) throw new Error("Demo hisaab never syncs");
  return makeOp(deviceId, hlc, [], "genesis", "genesis", {
    walay: state.walay,
    entries: state.entries,
    money: state.money,
    ...(state.householdName ? { householdName: state.householdName } : {})
  });
}

/** Diff two real states into record ops. Language/hide-amounts/onboarding
 *  are per-device and deliberately not synced. */
export function diffToOps(
  prev: AppState,
  next: AppState,
  deviceId: string,
  hlc: [number, number],
  parents: string[]
): SyncOp[] {
  if (prev.demoMode || next.demoMode) throw new Error("Demo hisaab never syncs");
  const ops: SyncOp[] = [];
  const tick = (): [number, number] => [hlc[0], hlc[1] + ops.length];
  const prevWalay = new Map(prev.walay.map((w) => [w.id, JSON.stringify(w)]));
  for (const w of next.walay) {
    if (prevWalay.get(w.id) !== JSON.stringify(w)) ops.push(makeOp(deviceId, tick(), parents, "wala", `wala:${w.id}`, w));
  }
  const dayId = (e: DayEntry) => `${e.walaId}|${e.date}`;
  const prevDays = new Map(prev.entries.map((e) => [dayId(e), JSON.stringify(e)]));
  const nextDays = new Map(next.entries.map((e) => [dayId(e), e]));
  for (const [id, e] of nextDays) {
    if (prevDays.get(id) !== JSON.stringify(e)) ops.push(makeOp(deviceId, tick(), parents, "day", `day:${id}`, e));
  }
  for (const id of prevDays.keys()) {
    if (!nextDays.has(id)) ops.push(makeOp(deviceId, tick(), parents, "day", `day:${id}`, null));
  }
  const prevMoney = new Map(prev.money.map((m) => [m.id, JSON.stringify(m)]));
  const nextMoney = new Map(next.money.map((m) => [m.id, m]));
  for (const [id, m] of nextMoney) {
    if (prevMoney.get(id) !== JSON.stringify(m)) ops.push(makeOp(deviceId, tick(), parents, "money", `money:${id}`, m));
  }
  for (const id of prevMoney.keys()) {
    if (!nextMoney.has(id)) ops.push(makeOp(deviceId, tick(), parents, "moneyVoid", `money:${id}`, { id }));
  }
  return ops;
}

// ---- End-to-end encryption (WebCrypto, no dependency) ----

const b64 = (bytes: Uint8Array): string =>
  btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
const unb64 = (s: string): Uint8Array =>
  Uint8Array.from(atob(s.replaceAll("-", "+").replaceAll("_", "/")), (c) => c.charCodeAt(0));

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
  const master = unb64(pairingCode);
  if (master.length !== 32) throw new Error("Pairing code galat hai");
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
  if (op.id !== wire.id) throw new Error("Sync op id mismatch");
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
  heads(): string[] {
    const ops = this.log();
    const referenced = new Set(ops.flatMap((o) => o.parents));
    return ops.filter((o) => !referenced.has(o.id)).map((o) => o.id);
  }

  enqueue(ops: SyncOp[]): void {
    if (this.demoMode) throw new Error("Demo hisaab never syncs");
    if (!ops.length) return;
    this.storage.set(this.logKey, JSON.stringify(mergeOps(this.log(), ops)));
    this.storage.set(this.outboxKey, JSON.stringify(mergeOps(this.pending(), ops)));
  }

  async syncNow(fetchFn: FetchFn = fetch): Promise<{ pushed: number; pulled: number; conflicts: SyncConflict[] }> {
    if (this.demoMode) throw new Error("Demo hisaab never syncs");
    if (!this.config) throw new Error("Sync band hai");
    const { baseUrl, keys } = this.config;
    const headers = { authorization: `Bearer ${keys.authToken}`, "content-type": "application/json" };

    let pushed = 0;
    const pending = this.pending();
    if (pending.length) {
      const wire = await Promise.all(pending.map((op) => encryptOp(op, keys)));
      const res = await fetchFn(`${baseUrl}/v1/ops`, {
        method: "POST",
        headers,
        body: JSON.stringify({ householdId: keys.householdId, ops: wire })
      });
      if (!res.ok) throw new Error(`Sync push fail: ${res.status}`);
      pushed = pending.length;
      this.storage.set(this.outboxKey, "[]");
    }

    const cursor = Number(this.storage.get(this.cursorKey) ?? "0");
    const res = await fetchFn(`${baseUrl}/v1/ops?householdId=${keys.householdId}&after=${cursor}`, { headers });
    if (!res.ok) throw new Error(`Sync pull fail: ${res.status}`);
    const body = (await res.json()) as { ops: WireOp[]; cursor: number };
    const remote = await Promise.all(body.ops.map((w) => decryptOp(w, keys)));
    const merged = mergeOps(this.log(), remote);
    this.storage.set(this.logKey, JSON.stringify(merged));
    this.storage.set(this.cursorKey, String(body.cursor));
    return { pushed, pulled: remote.length, conflicts: findConflicts(merged) };
  }
}
