# @dioptraxrpl/plugin-dioptra (ElizaOS)

ElizaOS plugin that checks any XRPL issued token with [Dioptra](https://dioptraxrpl.com) before your agent buys it, swaps into it, or opens a trust line.

- **Action `CHECK_XRPL_TOKEN`**: fires when a message names a token (currency + issuer address) and replies with allow / warn / block and the reasons.
- **Provider `DIOPTRA_TOKEN_GUARD`**: tells the model to run the check before any XRPL trade, and flags the token in the current message.
- **`guardTrade(runtime, currency, issuer)`**: one call to put inside your own trading or trust-line actions (works alongside other XRPL plugins).

Without a wallet it uses Dioptra's free daily sample. With a wallet it pays per call in RLUSD over x402 (a full report is 0.02 RLUSD).

## Install

```
elizaos plugins add @dioptraxrpl/plugin-dioptra
# or: npm install @dioptraxrpl/plugin-dioptra
```

```json
{
  "name": "my-xrpl-agent",
  "plugins": ["@elizaos/plugin-bootstrap", "@dioptraxrpl/plugin-dioptra"]
}
```

## Settings

| Setting | Default | Meaning |
|---|---|---|
| `DIOPTRA_WALLET_SEED` | (none) | Optional. Seed of a dedicated XRPL wallet holding a little RLUSD. Without it, the free daily sample is used. Keep it in `.env`, never in the character file. |
| `DIOPTRA_NETWORK` | `xrpl:0` | `xrpl:1` for testnet. |
| `DIOPTRA_MAX_RISK_INDEX` | 59 | Block above this. |
| `DIOPTRA_WARN_AT_RISK_INDEX` | 40 | Warn at or above this. |
| `DIOPTRA_ON_UNAVAILABLE` | `warn` | `block` to fail closed when no reading is available. |
| `DIOPTRA_MAX_PAYMENT_RLUSD` | 0.02 | Largest single payment. |
| `DIOPTRA_SESSION_BUDGET_RLUSD` | 1 | Total RLUSD the agent may spend per process. |
| `DIOPTRA_BASE_URL` | `https://api.dioptraxrpl.com` | Override for testing. |

## Guard your own actions

```ts
import { guardTrade, formatCheck } from "@dioptraxrpl/plugin-dioptra";

// inside your SWAP / TRUST_SET action handler, before signing anything:
const check = await guardTrade(runtime, currency, issuer, { sizeUsd: amountUsd });
if (check.decision === "block") {
  await callback?.({ text: formatCheck(check, currency) });
  return { success: false, text: formatCheck(check, currency) };
}
```

See [`examples/`](examples) for a character file and a guarded swap action.

## Compatibility

Written against the ElizaOS 1.x plugin API (`Plugin`, `Action`, `Provider`), typechecked against `@elizaos/core` 1.7 and 2.0.

## Payment safety

The kit pays only with the wallet in `DIOPTRA_WALLET_SEED`, and only when every one of these holds:
- scheme `exact` on the network you configured (`xrpl:0` mainnet by default, or `xrpl:1` testnet);
- asset is RLUSD from the official issuer for that network;
- amount is at or below `DIOPTRA_MAX_PAYMENT_RLUSD` (default 0.02);
- payee is Dioptra's published payout address (`rJaKCVGA9YKVbQADKfVSFLQANyQkZeBzjb`) when you use the default API URL (override with a custom client via `setDioptraClient`);
- the optional `DIOPTRA_SESSION_BUDGET_RLUSD` has room.

Anything else is refused before signing and surfaces as a payment-required error. Use a dedicated wallet holding only a few RLUSD. Never commit its seed; load it from an environment variable or a secrets manager.

**Risk data, not financial advice.** Dioptra reports facts read from the public XRP Ledger and a scored opinion of risk. It does not tell you to buy or sell anything. Not affiliated with Ripple or the XRPL Foundation.

MIT License.
