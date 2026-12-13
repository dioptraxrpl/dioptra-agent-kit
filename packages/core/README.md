# @dioptraxrpl/core

TypeScript client for [Dioptra](https://dioptraxrpl.com), the pay-per-call XRPL token and issuer risk API for AI agents. It wraps every endpoint, answers `402 Payment Required` by paying in RLUSD with [`x402-xrpl`](https://www.npmjs.com/package/x402-xrpl) using **your** wallet, falls back to the free daily sample when no wallet is set, and gives you a one-line guard: `checkTokenBeforeTrade`.

```
npm install @dioptraxrpl/core
```

## Quick start (no wallet, free sample)

```ts
import { DioptraClient } from "@dioptraxrpl/core";

const dioptra = new DioptraClient();
const check = await dioptra.checkTokenBeforeTrade("RLUSD", "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De");
console.log(check.decision, check.riskIndex, check.band);
console.log(check.reasons.join("\n"));
```

## Paid calls

```ts
import { Wallet } from "xrpl";
import { DioptraClient } from "@dioptraxrpl/core";

const dioptra = new DioptraClient({
  wallet: Wallet.fromSeed(process.env.DIOPTRA_WALLET_SEED!), // a dedicated wallet with a little RLUSD
  sessionBudgetRlusd: 1,                                      // stop after $1 of calls
});

const report = await dioptra.report("RLUSD", "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", { sizeUsd: 5000 });
console.log(report.data.reading.headline, report.paymentTx);
```

| Method | Endpoint | Price |
|---|---|---|
| `checkTokenBeforeTrade(currency, issuer, opts)` | report (paid) or sample (free) | 0.02 or free |
| `report(currency, issuer, { sizeUsd, include })` | `/v1/token/report` | 0.02 |
| `flags(currency, issuer)` | `/v1/token/flags` | 0.005 |
| `exitCapacity(currency, issuer, { sizesUsd, direction })` | `/v1/token/exit-capacity` | 0.01 |
| `issuerChanges(issuer, { limit, sinceDays })` | `/v1/issuer/changes` | 0.01 |
| `sample(currency, issuer)` | `/v1/sample` | free, 1/day |
| `discovery()`, `methodology()`, `keys()`, `trackRecord()` | free endpoints | free |

`currency` can be a 3-character code (`USD`), the 40-character hex code, or a symbol such as `RLUSD` (hex-encoded for you). `issuer` is the issuer's classic address.

Each call returns `{ data, source, paymentTx?, payer?, amountRlusd? }`. Errors: `DioptraError` (API answered with an error; never charged), `DioptraPaymentRequiredError` (payment needed and not made; carries the 402 body so you can pay it with your own x402 client), `DioptraBudgetError` (the cap or budget would be exceeded).

## checkTokenBeforeTrade options

| Option | Default | Meaning |
|---|---|---|
| `maxRiskIndex` | 59 | Block above this. |
| `warnAtRiskIndex` | 40 | Warn at or above this. |
| `sizeUsd` | 1000 | Trade size for the exit-liquidity check (paid reports). |
| `onUnavailable` | "warn" | Decision when no reading could be obtained. Use "block" to fail closed. |
| `onInsufficientData` | "warn" | Decision when the band is `insufficient_data`. |
| `useFreeSample` | true | Use the free sample when no wallet is configured. |

Returns `{ decision, reasons, riskIndex, band, confidence, headline, source, readingId, ledgerIndex, paymentTx, report, disclaimer }`.

## Custom signers

Pass `paymentHeaderFactory` (same contract as x402-xrpl) to sign with a hardware wallet or a remote signer, or `paidFetch` to use any x402 fetch you like.

## Payment safety

The kit pays only with the wallet **you** pass in, and only when every one of these holds:
- scheme `exact` on the network you configured (`xrpl:0` mainnet by default, or `xrpl:1` testnet);
- asset is RLUSD from the official issuer for that network;
- amount is at or below `maxPaymentRlusd` (default 0.02);
- payee is Dioptra's published payout address (`rJaKCVGA9YKVbQADKfVSFLQANyQkZeBzjb`) when you use the default API URL (override with `allowedPayTo`);
- the optional `sessionBudgetRlusd` has room.

Anything else is refused before signing and surfaces as a payment-required error. Use a dedicated wallet holding only a few RLUSD. Never commit its seed; load it from an environment variable or a secrets manager.

## Examples

- [`examples/check-token.ts`](examples/check-token.ts): free sample guard.
- [`examples/paid-report.ts`](examples/paid-report.ts): paid report with a budget.

**Risk data, not financial advice.** Dioptra reports facts read from the public XRP Ledger and a scored opinion of risk. It does not tell you to buy or sell anything. Not affiliated with Ripple or the XRPL Foundation.

MIT License.
