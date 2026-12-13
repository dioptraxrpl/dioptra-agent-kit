const ADDRESS = /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/;
const CODE3 = /^[A-Za-z0-9?!@#$%^&*<>(){}\[\]|]{3}$/;
const HEX40 = /^[0-9A-Fa-f]{40}$/;

export function isClassicAddress(v: string): boolean {
  return ADDRESS.test(v);
}

/** Accepts a 3-character code, a 40-hex code, or a 4-20 character symbol (e.g. "RLUSD"), which is hex-encoded. */
export function normalizeCurrency(input: string): string {
  const c = input.trim().replace(/^\$/, "");
  if (c.toUpperCase() === "XRP") throw new Error("XRP itself has no issuer; Dioptra checks issued tokens.");
  if (HEX40.test(c)) return c.toUpperCase();
  if (CODE3.test(c)) return c;
  if (c.length >= 4 && c.length <= 20 && /^[\x20-\x7E]+$/.test(c)) {
    let hex = "";
    for (const ch of c) hex += ch.charCodeAt(0).toString(16).padStart(2, "0");
    return hex.toUpperCase().padEnd(40, "0");
  }
  throw new Error("currency must be a 3-character code, a 40-character hex code, or a 4-20 character symbol.");
}

export function assertIssuer(issuer: string): string {
  const i = issuer.trim();
  if (!isClassicAddress(i)) throw new Error("issuer must be a classic XRPL address (starts with r).");
  return i;
}
