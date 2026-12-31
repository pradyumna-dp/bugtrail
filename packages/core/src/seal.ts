/** Encrypts what an install must keep and read back, such as a mail password. */

const IV_BYTES = 12;
const encoder = new TextEncoder();

/** The secret is long and random, so one round of hashing makes a good key of it. */
async function keyOf(secret: string): Promise<CryptoKey> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(`bugtrail-seal\n${secret}`));
  return crypto.subtle.importKey('raw', digest, 'AES-GCM', false, ['encrypt', 'decrypt']);
}

/** `owner` ties the result to one row, so that it cannot be read from another one. */
export async function seal(secret: string, owner: string, value: unknown): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const text = encoder.encode(JSON.stringify(value));
  const sealed = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(owner) },
    await keyOf(secret),
    text,
  );
  return `v1:${toBase64(new Uint8Array([...iv, ...new Uint8Array(sealed)]))}`;
}

/** Throws when the secret is another one than it was sealed with. */
export async function unseal(secret: string, owner: string, sealed: string): Promise<unknown> {
  const bytes = fromBase64(sealed.replace(/^v1:/, ''));
  const text = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: bytes.slice(0, IV_BYTES),
      additionalData: encoder.encode(owner),
    },
    await keyOf(secret),
    bytes.slice(IV_BYTES),
  );
  return JSON.parse(new TextDecoder().decode(text)) as unknown;
}

export function toBase64(bytes: Uint8Array): string {
  let text = '';
  for (const byte of bytes) text += String.fromCharCode(byte);
  return btoa(text);
}

export function fromBase64(text: string): Uint8Array<ArrayBuffer> {
  return Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
}
