import { isClassicAddress } from "./validate.js";

/**
 * Pull a token (currency + issuer) out of free text, for chat-driven agents.
 * Understands "RLUSD rMxCK...", "currency=524C55... issuer=r...", "$SOLO.rsoLo2S1kiGeCcn6hCUXVrCpGMWLrRrLZz", "SOLO/rsoLo...".
 */
export function extractToken(text: string): { currency: string; issuer: string } | null {
  const addrs = text.match(/\br[1-9A-HJ-NP-Za-km-z]{24,34}\b/g)?.filter(isClassicAddress) ?? [];
  if (!addrs.length) return null;
  const issuer = addrs[0];
  const hex = text.match(/\b[0-9A-Fa-f]{40}\b/);
  if (hex) return { currency: hex[0].toUpperCase(), issuer };
  const kv = text.match(/currency\s*[=:]\s*\$?([A-Za-z0-9]{3,20})\b/i);
  if (kv) return { currency: kv[1], issuer };
  const joined = text.match(/\$?([A-Za-z0-9]{3,20})\s*[./:]\s*r[1-9A-HJ-NP-Za-km-z]{24,34}/);
  if (joined) return { currency: joined[1], issuer };
  const dollar = text.match(/\$([A-Za-z][A-Za-z0-9]{2,19})\b/);
  if (dollar) return { currency: dollar[1], issuer };
  const STOP = new Set(["THE", "AND", "FOR", "CHECK", "TOKEN", "ISSUER", "BUY", "SELL", "SWAP", "TRADE", "IS", "SAFE", "THIS", "WITH", "FROM", "XRPL", "PLEASE", "RISK", "REPORT", "SCAN", "BEFORE", "OPEN", "TRUSTLINE", "TRUST", "LINE", "CURRENCY", "ABOUT", "WHAT", "CAN", "YOU"]);
  const before = text.slice(0, text.indexOf(issuer));
  const words = before.match(/\b[A-Z][A-Z0-9]{2,19}\b/g)?.filter((w) => !STOP.has(w) && w !== "XRP");
  if (words?.length) return { currency: words[words.length - 1], issuer };
  return null;
}
