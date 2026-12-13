import { tool } from "ai";
import { z } from "zod";
import { DioptraClient, DISCLAIMER, type CheckOptions, type DioptraClientOptions, type TradeCheck } from "@dioptraxrpl/core";

export { DioptraClient } from "@dioptraxrpl/core";

const token = {
  currency: z.string().min(3).max(40).describe("Token currency: 3-character code (e.g. USD), 40-character hex code, or a symbol like RLUSD"),
  issuer: z.string().regex(/^r[1-9A-HJ-NP-Za-km-z]{24,34}$/).describe("Issuer account, classic XRPL address starting with r"),
};

export interface DioptraToolsOptions extends DioptraClientOptions {
  /** An existing client; overrides the other client options. */
  client?: DioptraClient;
  /** Defaults for checkXrplTokenBeforeTrade (maxRiskIndex, warnAtRiskIndex, onUnavailable...). */
  check?: CheckOptions;
  /** Include the paid detail tools (flags, exit capacity, issuer changes, full report). Default: true when a wallet or signer is configured. */
  includePaidTools?: boolean;
}

function slim(c: TradeCheck) {
  const { report, ...rest } = c;
  return { ...rest, topChecks: report?.drivers?.slice(0, 5) };
}

/**
 * Vercel AI SDK tools. Pass to generateText/streamText: { tools: dioptraTools({ wallet }) }.
 * Without a wallet only checkXrplTokenBeforeTrade is returned, and it uses the free daily sample.
 */
export function dioptraTools(options: DioptraToolsOptions = {}) {
  const client = options.client ?? new DioptraClient(options);
  const checkDefaults = options.check ?? {};

  const checkXrplTokenBeforeTrade = tool({
    description:
      "Check an XRPL issued token with Dioptra BEFORE buying, swapping, or opening a trust line. Returns decision allow | warn | block, a 0-100 risk index and plain-English reasons (issuer clawback/freeze powers, exit liquidity, LP lock, name imitation, issuer history). Never trade a token that returns block. " + DISCLAIMER,
    inputSchema: z.object({
      ...token,
      sizeUsd: z.number().min(1).max(10_000_000).optional().describe("Planned trade size in USD, used for the exit-liquidity check"),
    }),
    execute: async ({ currency, issuer, sizeUsd }) =>
      slim(await client.checkTokenBeforeTrade(currency, issuer, { ...checkDefaults, ...(sizeUsd != null ? { sizeUsd } : {}) })),
  });

  const includePaid = options.includePaidTools ?? client.canPay;
  if (!includePaid) return { checkXrplTokenBeforeTrade };

  return {
    checkXrplTokenBeforeTrade,
    getXrplTokenFlags: tool({
      description: "Dioptra issuer flags for an XRPL token: clawback, freeze, key control, authorization, transfer fee, domain, frozen trust lines, name-imitation check. Facts only. Costs $0.005 in RLUSD.",
      inputSchema: z.object(token),
      execute: async ({ currency, issuer }) => (await client.flags(currency, issuer)).data,
    }),
    getXrplExitCapacity: tool({
      description: "Dioptra exit capacity: how much of an XRPL token converts to XRP within 1%, 2% and 5% price impact, AMM and order book routed together, plus the cost of given sizes. Costs $0.01 in RLUSD.",
      inputSchema: z.object({ ...token, sizesUsd: z.array(z.number().min(1).max(10_000_000)).max(5).optional(), direction: z.enum(["exit", "entry"]).optional() }),
      execute: async ({ currency, issuer, sizesUsd, direction }) => (await client.exitCapacity(currency, issuer, { sizesUsd, direction })).data,
    }),
    getXrplIssuerChanges: tool({
      description: "Dioptra issuer rule-change history: every change to an XRPL issuer account's rules (clawback, freeze, auth, fee, domain, keys, blackhole) with tx hashes and a coverage note. Costs $0.01 in RLUSD.",
      inputSchema: z.object({ issuer: token.issuer, sinceDays: z.number().int().min(1).max(36500).optional(), limit: z.number().int().min(1).max(500).optional() }),
      execute: async ({ issuer, sinceDays, limit }) => (await client.issuerChanges(issuer, { sinceDays, limit })).data,
    }),
    getXrplTokenReport: tool({
      description: "Dioptra full report on an XRPL token: 12 weighted checks, 0-100 risk index, band, every reason listed, signed reading. Costs $0.02 in RLUSD.",
      inputSchema: z.object({ ...token, sizeUsd: z.number().min(1).max(10_000_000).optional() }),
      execute: async ({ currency, issuer, sizeUsd }) => (await client.report(currency, issuer, { sizeUsd })).data,
    }),
  };
}

export default dioptraTools;
