# Dioptra Agent Kit

Make "check this token first" the default step for AI agents that trade on the XRP Ledger.

[Dioptra](https://dioptraxrpl.com) is a pay-per-call API that returns risk data on XRPL issued tokens and their issuers: issuer powers (clawback, freeze, keys), exit liquidity across the AMM and order book, LP lock, name imitation, issuer rule-change history, and a 0-100 risk index with every reason listed. Calls are paid per request over [x402](https://www.x402.org/) in RLUSD on XRPL mainnet. No account, no API key. Without a wallet you still get one free full report per day.

This repo holds free, MIT-licensed packages that put Dioptra inside the frameworks XRPL agents are built on:

| Package | For | Language |
|---|---|---|
| [`@dioptraxrpl/core`](packages/core) | Any JS/TS agent: client, x402 pay-and-retry, `checkTokenBeforeTrade` | TypeScript |
| [`@dioptraxrpl/plugin-dioptra`](packages/plugin-elizaos) | ElizaOS agents: `CHECK_XRPL_TOKEN` action, guard provider, `guardTrade()` for your own actions | TypeScript |
| [`@dioptraxrpl/ai-sdk`](packages/ai-sdk) | Vercel AI SDK (`generateText`, `streamText`, agents) | TypeScript |
| [`dioptra-xrpl`](python/dioptra-xrpl) | Any Python agent: client, x402 pay-and-retry, `check_token_before_trade` | Python |
| [`langchain-dioptra`](python/langchain-dioptra) | LangChain and LangGraph tools | Python |

Prefer MCP? Point any MCP client at `https://api.dioptraxrpl.com/mcp` (Streamable HTTP). It is listed in the official MCP Registry.

## The guard in one call

```ts
import { DioptraClient } from "@dioptraxrpl/core";

const dioptra = new DioptraClient();               // free daily sample; pass { wallet } to pay per call
const check = await dioptra.checkTokenBeforeTrade("RLUSD", "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", { maxRiskIndex: 59 });
if (check.decision === "block") throw new Error(check.reasons.join("\n"));
```

```python
from dioptra_xrpl import DioptraClient

check = DioptraClient().check_token_before_trade("RLUSD", "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", max_risk_index=59)
if check.decision == "block":
    raise RuntimeError("\n".join(check.reasons))
```

Decisions: **block** when the risk index is above `maxRiskIndex` (default 59, so "high" and "severe" are blocked), **warn** at or above `warnAtRiskIndex` (default 40, "elevated") or when data is insufficient, otherwise **allow**. If no reading can be had (sample used up, network error), the result is `onUnavailable` (default "warn"; set "block" to fail closed).

## Prices

| Call | Endpoint | Price (RLUSD, 1 RLUSD = $1) |
|---|---|---|
| Issuer flags | `/v1/token/flags` | 0.005 |
| Exit capacity | `/v1/token/exit-capacity` | 0.01 |
| Issuer rule changes | `/v1/issuer/changes` | 0.01 |
| Full report (0-100 risk index, 12 checks) | `/v1/token/report` | 0.02 |
| Free sample (full report) | `/v1/sample` | free, 1 per caller per UTC day |

The live 402 response is authoritative; see `https://api.dioptraxrpl.com/.well-known/x402`.

## Payment safety

The kit pays only with the wallet **you** pass in, and only when every one of these holds:
- scheme `exact` on the network you configured (`xrpl:0` mainnet by default, or `xrpl:1` testnet);
- asset is RLUSD from the official issuer for that network;
- amount is at or below `maxPaymentRlusd` (default 0.02);
- payee is Dioptra's published payout address (`rJaKCVGA9YKVbQADKfVSFLQANyQkZeBzjb`) when you use the default API URL (override with `allowedPayTo`);
- the optional `sessionBudgetRlusd` has room.

Anything else is refused before signing and surfaces as a payment-required error. Use a dedicated wallet holding only a few RLUSD. Never commit its seed; load it from an environment variable or a secrets manager.

## Verifying readings

Every priced response carries a `proof`: the ledger index and hash it was read from, a SHA-256 of the reading, and an Ed25519 signature. Public keys: `https://api.dioptraxrpl.com/v1/keys`. Track record: `/v1/track-record`. Scoring rules: `/v1/methodology`.

## Develop

```
npm install && npm run build && npm test           # TypeScript packages
python -m venv .venv && . .venv/bin/activate
pip install -e 'python/dioptra-xrpl[pay,test]' -e python/langchain-dioptra
(cd python/dioptra-xrpl && pytest -q) && (cd python/langchain-dioptra && pytest -q)
```

Tests mock the HTTP and 402 responses and the signer. They never make a real payment.

**Risk data, not financial advice.** Dioptra reports facts read from the public XRP Ledger and a scored opinion of risk. It does not tell you to buy or sell anything. Not affiliated with Ripple or the XRPL Foundation.

MIT License.
