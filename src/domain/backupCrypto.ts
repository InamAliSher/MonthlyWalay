const ITERATIONS = 210_000;
const b64 = (bytes: Uint8Array) => {
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
};
const unb64 = (value: string) => Uint8Array.from(atob(value), (ch) => ch.charCodeAt(0));

async function keyFor(passphrase: string, salt: Uint8Array, iterations = ITERATIONS): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey("raw", new TextEncoder().encode(passphrase), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

export interface EncryptedBackup {
  monthlyWalayBackup: 1;
  encrypted: true;
  kdf: "PBKDF2-SHA256";
  iterations: number;
  salt: string;
  iv: string;
  data: string;
}

export async function encryptBackupText(plainText: string, passphrase: string): Promise<string> {
  passphrase = passphrase.normalize("NFC");
  if (passphrase.length < 10 || /^(.)\1+$/.test(passphrase) || ["password123", "1234567890", "qwertyuiop"].includes(passphrase.toLowerCase()))
    throw new Error("Passphrase kam se kam 10 characters ka, aasan wala na rakhein.");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await keyFor(passphrase, salt);
  const encrypted = await crypto.subtle.encrypt({ name: "AES-GCM", iv: iv as BufferSource }, key, new TextEncoder().encode(plainText));
  const wrapper: EncryptedBackup = {
    monthlyWalayBackup: 1,
    encrypted: true,
    kdf: "PBKDF2-SHA256",
    iterations: ITERATIONS,
    salt: b64(salt),
    iv: b64(iv),
    data: b64(new Uint8Array(encrypted))
  };
  return JSON.stringify(wrapper);
}

export const isEncryptedBackupText = (text: string): boolean => {
  try {
    const value = JSON.parse(text.replace(/^\uFEFF/, "")) as Partial<EncryptedBackup>;
    return value.monthlyWalayBackup === 1 && value.encrypted === true;
  } catch {
    return false;
  }
};

export async function decryptBackupText(text: string, passphrase: string): Promise<string> {
  const value = JSON.parse(text.replace(/^\uFEFF/, "")) as Partial<EncryptedBackup>;
  if (
    value.monthlyWalayBackup !== 1 ||
    value.encrypted !== true ||
    value.kdf !== "PBKDF2-SHA256" ||
    typeof value.iterations !== "number" || !Number.isInteger(value.iterations) || value.iterations < 50_000 || value.iterations > 2_000_000 ||
    typeof value.salt !== "string" ||
    typeof value.iv !== "string" ||
    typeof value.data !== "string"
  )
    throw new Error("Protected backup sahi nahi hai.");
  const key = await keyFor(passphrase.normalize("NFC"), unb64(value.salt), value.iterations);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: unb64(value.iv) as BufferSource },
    key,
    unb64(value.data) as BufferSource
  );
  return new TextDecoder().decode(plain);
}
