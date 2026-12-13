// npx tsx examples/check-token.ts RLUSD rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De
import { DioptraClient } from "@dioptraxrpl/core";

const [currency = "RLUSD", issuer = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De"] = process.argv.slice(2);
const check = await new DioptraClient().checkTokenBeforeTrade(currency, issuer);
console.log(check.decision.toUpperCase(), check.riskIndex, check.band);
for (const r of check.reasons) console.log(" -", r);
console.log(check.disclaimer);
