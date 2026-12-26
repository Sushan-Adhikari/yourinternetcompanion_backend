const hex = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b as ArrayBuffer)].map(x => x.toString(16).padStart(2, '0')).join('');
const bytes = (s: string) => new TextEncoder().encode(s);
export const sha = async (s: string) => hex(await crypto.subtle.digest('SHA-256', bytes(s)));
export const random = () => hex(crypto.getRandomValues(new Uint8Array(32)));

/** Runs in the browser, so the password itself is never sent. Slow on purpose, to make guessing expensive. */
export async function stretch(password: string, username: string) {
  const key = await crypto.subtle.importKey('raw', bytes(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: bytes(`yourinternetcompanion ${username.trim().toLowerCase()}`), iterations: 210_000 }, key, 256));
}

/** 80 random bits, written without letters that look alike. */
export function recoveryCode() {
  const letters = 'ABCDEFGHJKMNPQRSTVWXYZ23456789'.slice(0, 32), out: string[] = [];
  while (out.length < 16) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < letters.length * Math.floor(256 / letters.length) && out.length < 16) out.push(letters[b % letters.length]);
  return out.join('').replace(/(.{4})(?=.)/g, '$1-');
}
export const cleanCode = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
