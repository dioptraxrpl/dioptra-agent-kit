# @dioptraxrpl/ai-sdk (Vercel AI SDK)

[Vercel AI SDK](https://ai-sdk.dev) tools that let any model check an XRPL token with [Dioptra](https://dioptraxrpl.com) before it trades.

```
npm install @dioptraxrpl/ai-sdk ai zod
```

```ts
import { generateText, stepCountIs } from "ai";
import { openai } from "@ai-sdk/openai";
import { dioptraTools } from "@dioptraxrpl/ai-sdk";

const { text } = await generateText({
  model: openai("gpt-4.1"),
  tools: dioptraTools(),                 // free daily sample; pass { wallet } for paid calls
  stopWhen: stepCountIs(3),
  prompt: "Is it safe to buy RLUSD issued by rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De?",
});
```

## Tools

| Tool | When included | Price |
|---|---|---|
| `checkXrplTokenBeforeTrade` | always | 0.02 RLUSD, or the free daily sample without a wallet |
| `getXrplTokenReport` | wallet or signer configured | 0.02 |
| `getXrplTokenFlags` | wallet or signer configured | 0.005 |
| `getXrplExitCapacity` | wallet or signer configured | 0.01 |
| `getXrplIssuerChanges` | wallet or signer configured | 0.01 |

`dioptraTools(options)` takes every `DioptraClient` option (`wallet`, `network`, `maxPaymentRlusd`, `sessionBudgetRlusd`, `allowedPayTo`, `paymentHeaderFactory`...) plus `client` (reuse one), `check` (defaults such as `{ maxRiskIndex: 50, onUnavailable: "block" }`) and `includePaidTools`.

```ts
import { Wallet } from "xrpl";
const tools = dioptraTools({ wallet: Wallet.fromSeed(process.env.DIOPTRA_WALLET_SEED!), sessionBudgetRlusd: 1 });
```

Compatible with AI SDK 5 and later (`tool({ inputSchema, execute })`; typechecked against `ai` 5.0 and 7.1) and zod 3.25+ or 4.

## Payment safety

The kit pays only with the wallet **you** pass in, and only when every one of these holds:
- scheme `exact` on the network you configured (`xrpl:0` mainnet by default, or `xrpl:1` testnet);
- asset is RLUSD from the official issuer for that network;
- amount is at or below `maxPaymentRlusd` (default 0.02);
- payee is Dioptra's published payout address (`rJaKCVGA9YKVbQADKfVSFLQANyQkZeBzjb`) when you use the default API URL (override with `allowedPayTo`);
- the optional `sessionBudgetRlusd` has room.

Anything else is refused before signing and surfaces as a payment-required error. Use a dedicated wallet holding only a few RLUSD. Never commit its seed; load it from an environment variable or a secrets manager.

**Risk data, not financial advice.** Dioptra reports facts read from the public XRP Ledger and a scored opinion of risk. It does not tell you to buy or sell anything. Not affiliated with Ripple or the XRPL Foundation.

MIT License.
