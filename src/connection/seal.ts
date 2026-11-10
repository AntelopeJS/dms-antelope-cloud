import {
  createCipheriv,
  createDecipheriv,
  createSecretKey,
  hkdfSync,
  type KeyObject,
  randomBytes,
} from "node:crypto";

const CIPHER = "aes-256-gcm";
const KEY_BYTES = 32;
const IV_BYTES = 12;
const TAG_BYTES = 16;
const KEY_SALT = "antelope-cloud";
const KEY_INFO = "connection-token";

/**
 * A secret encrypted for one tenant with AES-256-GCM, each part in base64.
 * The tenant id is its additional authenticated data, so it opens only for
 * the tenant it was sealed for.
 */
export interface Sealed {
  readonly iv: string;
  readonly tag: string;
  readonly data: string;
}

/** The AES-256 key that seals the module's secrets: HKDF-SHA256 of `secretKey`. */
export function deriveSealingKey(secretKey: string): KeyObject {
  return createSecretKey(
    Buffer.from(hkdfSync("sha256", secretKey, KEY_SALT, KEY_INFO, KEY_BYTES)),
  );
}

/** Encrypts `plaintext` for `tenantId`, with a fresh random IV. */
export function seal(
  key: KeyObject,
  tenantId: string,
  plaintext: string,
): Sealed {
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(CIPHER, key, iv, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(tenantId));
  const data = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  return {
    iv: iv.toString("base64"),
    tag: cipher.getAuthTag().toString("base64"),
    data: data.toString("base64"),
  };
}

/**
 * Decrypts what {@link seal} encrypted.
 *
 * @throws When the key or the tenant differ from the ones it was sealed with,
 * or any part was altered.
 */
export function open(key: KeyObject, tenantId: string, sealed: Sealed): string {
  const decipher = createDecipheriv(
    CIPHER,
    key,
    Buffer.from(sealed.iv, "base64"),
    { authTagLength: TAG_BYTES },
  );
  decipher.setAAD(Buffer.from(tenantId));
  decipher.setAuthTag(Buffer.from(sealed.tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(sealed.data, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
