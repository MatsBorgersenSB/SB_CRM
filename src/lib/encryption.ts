import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;
const VERSION_PREFIX = "enc:v1:";

export class TokenDecryptionError extends Error {
  constructor(message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "TokenDecryptionError";
  }
}

export type DecryptTokenOptions = {
  /**
   * Explicit escape hatch ONLY for one-off legacy DB migration scripts.
   * Never enable in runtime request/job paths.
   */
  allowLegacyPlaintext?: boolean;
};

/** True when local dev is using the built-in key instead of TOKEN_ENCRYPTION_SECRET. */
export function usesDevEncryptionFallback(): boolean {
  return !process.env.TOKEN_ENCRYPTION_SECRET?.trim() && process.env.NODE_ENV !== "production";
}

/**
 * Derive a 32-byte AES key from TOKEN_ENCRYPTION_SECRET.
 * Dev fallback: deterministic SHA-256 of a local-only salt (never use in production).
 */
function resolveEncryptionKey(): Buffer {
  const secret = process.env.TOKEN_ENCRYPTION_SECRET?.trim();
  if (secret) {
    return createHash("sha256").update(secret, "utf8").digest();
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "TOKEN_ENCRYPTION_SECRET must be set in production to encrypt OAuth tokens at rest",
    );
  }

  // Secure 32-byte key material for local/dev only.
  return createHash("sha256")
    .update("smartcrm-dev-token-encryption-fallback-v1", "utf8")
    .digest();
}

function isEncryptedPayload(value: string): boolean {
  return value.startsWith(VERSION_PREFIX);
}

/**
 * Encrypt plaintext with AES-256-GCM.
 * Output format: enc:v1:<iv_b64url>:<tag_b64url>:<ciphertext_b64url>
 */
export function encryptToken(text: string): string {
  if (!text) return text;
  if (isEncryptedPayload(text)) return text;

  const key = resolveEncryptionKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
  const encrypted = Buffer.concat([cipher.update(text, "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();

  return [
    "enc:v1",
    iv.toString("base64url"),
    tag.toString("base64url"),
    encrypted.toString("base64url"),
  ].join(":");
}

/**
 * Decrypt AES-256-GCM ciphertext produced by encryptToken.
 * Strict by default: requires the `enc:v1:` prefix and throws `TokenDecryptionError`
 * on unprefixed plaintext strings unless `allowLegacyPlaintext: true` is explicitly
 * passed by a one-off migration script.
 */
export function decryptToken(
  cipherText: string,
  options?: DecryptTokenOptions,
): string {
  if (!cipherText) {
    throw new TokenDecryptionError("Cannot decrypt empty token payload");
  }
  if (!isEncryptedPayload(cipherText)) {
    if (options?.allowLegacyPlaintext === true) {
      return cipherText;
    }
    throw new TokenDecryptionError(
      `Encrypted token must carry the "${VERSION_PREFIX}" prefix (unprefixed plaintext tokens are rejected)`,
    );
  }

  const parts = cipherText.split(":");
  // enc : v1 : iv : tag : ciphertext
  if (parts.length !== 5 || parts[0] !== "enc" || parts[1] !== "v1") {
    throw new TokenDecryptionError("Invalid encrypted token format");
  }

  const [, , ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new TokenDecryptionError("Invalid encrypted token segments");
  }

  const key = resolveEncryptionKey();
  const iv = Buffer.from(ivB64, "base64url");
  const tag = Buffer.from(tagB64, "base64url");
  const data = Buffer.from(dataB64, "base64url");

  if (iv.length !== IV_LENGTH || tag.length !== AUTH_TAG_LENGTH) {
    throw new TokenDecryptionError("Invalid encrypted token IV or authentication tag length");
  }

  try {
    const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: AUTH_TAG_LENGTH });
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
    return decrypted.toString("utf8");
  } catch (error) {
    throw new TokenDecryptionError("Failed to decrypt token payload", { cause: error });
  }
}

export function isTokenEncrypted(value: string | null | undefined): boolean {
  return Boolean(value && isEncryptedPayload(value));
}
