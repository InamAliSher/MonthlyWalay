export interface PinRecord {
  version: 1;
  salt: string;
  hash: string;
  recoverySalt: string;
  recoveryHash: string;
  iterations: number;
  createdAt: string;
}

const ITERATIONS = 120_000;
const b64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));
const unb64 = (value: string) => Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0));

async function derive(secret: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(secret), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations }, key, 256);
  return new Uint8Array(bits);
}

const equal = (a: Uint8Array, b: Uint8Array) => {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i]! ^ b[i]!;
  return diff === 0;
};

export const validPin = (pin: string) => /^\d{4,8}$/.test(pin);
export const normalizeRecoveryCode = (code: string) => code.toUpperCase().replace(/[^A-Z0-9]/g, "");

export function makeRecoveryCode(): string {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  const raw = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
  return raw.replace(/(.{4})(?=.)/g, "$1-");
}

export async function createPinRecord(pin: string, recoveryCode: string): Promise<PinRecord> {
  if (!validPin(pin)) throw new Error("PIN 4 se 8 digits ka hona chahiye.");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const recoverySalt = crypto.getRandomValues(new Uint8Array(16));
  const [hash, recoveryHash] = await Promise.all([
    derive(pin, salt, ITERATIONS),
    derive(normalizeRecoveryCode(recoveryCode), recoverySalt, ITERATIONS)
  ]);
  return {
    version: 1,
    salt: b64(salt),
    hash: b64(hash),
    recoverySalt: b64(recoverySalt),
    recoveryHash: b64(recoveryHash),
    iterations: ITERATIONS,
    createdAt: new Date().toISOString()
  };
}

export function parsePinRecord(raw: string | null): PinRecord | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PinRecord>;
    if (
      value.version !== 1 ||
      typeof value.salt !== "string" ||
      typeof value.hash !== "string" ||
      typeof value.recoverySalt !== "string" ||
      typeof value.recoveryHash !== "string" ||
      typeof value.iterations !== "number" ||
      value.iterations < 50_000 ||
      value.iterations > 1_000_000
    )
      return null;
    if (!Number.isInteger(value.iterations)) return null;
    if (unb64(value.salt).length !== 16 || unb64(value.recoverySalt).length !== 16) return null;
    if (unb64(value.hash).length !== 32 || unb64(value.recoveryHash).length !== 32) return null;
    if (typeof value.createdAt !== "string" || Number.isNaN(Date.parse(value.createdAt))) return null;
    return value as PinRecord;
  } catch {
    return null;
  }
}

export async function verifyPin(record: PinRecord, pin: string): Promise<boolean> {
  if (!validPin(pin)) return false;
  return equal(await derive(pin, unb64(record.salt), record.iterations), unb64(record.hash));
}

export async function verifyRecoveryCode(record: PinRecord, code: string): Promise<boolean> {
  const normalized = normalizeRecoveryCode(code);
  if (normalized.length !== 16) return false;
  return equal(await derive(normalized, unb64(record.recoverySalt), record.iterations), unb64(record.recoveryHash));
}

/** Tri-state: a present-but-corrupt PIN record must fail closed,
 *  never open the hisaab as if no PIN was set. */
export function pinRecordState(raw: string | null): "absent" | "valid" | "corrupt" {
  if (!raw) return "absent";
  return parsePinRecord(raw) ? "valid" : "corrupt";
}
