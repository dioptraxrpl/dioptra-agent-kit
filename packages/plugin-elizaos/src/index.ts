import type { Action, ActionResult, HandlerCallback, IAgentRuntime, Memory, Plugin, Provider, State } from "@elizaos/core";
import { DioptraClient, DISCLAIMER, extractToken, type CheckOptions, type TradeCheck } from "@dioptraxrpl/core";
import { Wallet } from "xrpl";

export { DioptraClient } from "@dioptraxrpl/core";
export type { TradeCheck, CheckOptions } from "@dioptraxrpl/core";

const clients = new WeakMap<object, DioptraClient>();

function num(v: unknown, d: number): number {
  const n = typeof v === "number" ? v : Number(v);
  return v == null || v === "" || !Number.isFinite(n) ? d : n;
}

/**
 * The Dioptra client for this agent, built once from its settings:
 * DIOPTRA_WALLET_SEED (optional; without it the free daily sample is used), DIOPTRA_NETWORK,
 * DIOPTRA_MAX_PAYMENT_RLUSD (default 0.02), DIOPTRA_SESSION_BUDGET_RLUSD (default 1), DIOPTRA_BASE_URL.
 */
export function getDioptraClient(runtime: IAgentRuntime): DioptraClient {
  const hit = clients.get(runtime);
  if (hit) return hit;
  const get = (k: string) => runtime.getSetting(k) as string | number | boolean | null | undefined;
  const seed = get("DIOPTRA_WALLET_SEED");
  const network = (get("DIOPTRA_NETWORK") as string) || "xrpl:0";
  const client = new DioptraClient({
    baseUrl: (get("DIOPTRA_BASE_URL") as string) || undefined,
    network: network === "xrpl:1" ? "xrpl:1" : "xrpl:0",
    wallet: typeof seed === "string" && seed ? Wallet.fromSeed(seed) : undefined,
    maxPaymentRlusd: num(get("DIOPTRA_MAX_PAYMENT_RLUSD"), 0.02),
    sessionBudgetRlusd: num(get("DIOPTRA_SESSION_BUDGET_RLUSD"), 1),
  });
  clients.set(runtime, client);
  return client;
}

/** Use your own client (custom signer, budget, base URL) instead of the one built from settings. */
export function setDioptraClient(runtime: IAgentRuntime, client: DioptraClient): void {
  clients.set(runtime, client);
}

function checkOptions(runtime: IAgentRuntime, extra: CheckOptions = {}): CheckOptions {
  const g = (k: string) => runtime.getSetting(k);
  const onU = g("DIOPTRA_ON_UNAVAILABLE");
  return {
    maxRiskIndex: num(g("DIOPTRA_MAX_RISK_INDEX"), 59),
    warnAtRiskIndex: num(g("DIOPTRA_WARN_AT_RISK_INDEX"), 40),
    onUnavailable: onU === "allow" || onU === "block" ? onU : "warn",
    ...extra,
  };
}

/**
 * Call this from any trading or trust-line action before it acts:
 *   const check = await guardTrade(runtime, currency, issuer);
 *   if (check.decision === "block") return { success: false, text: formatCheck(check) };
 */
export async function guardTrade(runtime: IAgentRuntime, currency: string, issuer: string, options: CheckOptions = {}): Promise<TradeCheck> {
  return getDioptraClient(runtime).checkTokenBeforeTrade(currency, issuer, checkOptions(runtime, options));
}

/** One short message for the chat. */
export function formatCheck(c: TradeCheck, label?: string): string {
  const head = { allow: "OK to proceed", warn: "Caution", block: "Do not trade" }[c.decision];
  const what = label ? label + ": " : "";
  const score = c.riskIndex == null ? "no reading" : "risk index " + c.riskIndex + "/100 (" + c.band + ")";
  const src = c.source === "paid" ? "paid report" + (c.paymentTx ? ", payment " + c.paymentTx.slice(0, 12) + "..." : "") : c.source === "sample" ? "free daily sample" : "unavailable";
  const reasons = c.reasons.slice(0, 5).map((r) => "- " + r).join("\n");
  return head + " — " + what + score + ".\n" + reasons + "\nSource: Dioptra " + src + (c.readingId ? ", reading " + c.readingId : "") + ". " + DISCLAIMER;
}

export const checkXrplTokenAction: Action = {
  name: "CHECK_XRPL_TOKEN",
  similes: ["CHECK_TOKEN_RISK", "XRPL_TOKEN_RISK", "IS_TOKEN_SAFE", "VET_XRPL_TOKEN", "RUG_CHECK_XRPL", "DIOPTRA_CHECK"],
  description:
    "Check an XRPL issued token (currency + issuer address) with Dioptra before buying, swapping, or opening a trust line. Returns allow, warn or block with reasons: issuer powers (clawback, freeze), exit liquidity, LP lock, name imitation, issuer history. Run this before any XRPL trade.",
  validate: async (_runtime: IAgentRuntime, message: Memory) => extractToken(String(message?.content?.text ?? "")) != null,
  handler: async (runtime: IAgentRuntime, message: Memory, _state?: State, _options?: unknown, callback?: HandlerCallback): Promise<ActionResult> => {
    const tok = extractToken(String(message?.content?.text ?? ""));
    if (!tok) {
      const text = "I need the token's currency code and issuer address (r...) to check it.";
      await callback?.({ text, actions: ["CHECK_XRPL_TOKEN"] });
      return { success: false, text };
    }
    try {
      const check = await guardTrade(runtime, tok.currency, tok.issuer);
      const text = formatCheck(check, tok.currency + " (" + tok.issuer + ")");
      await callback?.({ text, actions: ["CHECK_XRPL_TOKEN"] });
      const { report: _r, ...summary } = check;
      return { success: true, text, values: { dioptraDecision: check.decision, dioptraRiskIndex: check.riskIndex, dioptraBand: check.band }, data: { dioptra: summary } };
    } catch (e) {
      const text = "Could not check that token: " + (e instanceof Error ? e.message : String(e));
      await callback?.({ text, actions: ["CHECK_XRPL_TOKEN"] });
      return { success: false, text, error: text };
    }
  },
  examples: [
    [
      { name: "{{user1}}", content: { text: "Is RLUSD rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De safe to hold?" } },
      { name: "{{agent}}", content: { text: "Let me check that token with Dioptra.", actions: ["CHECK_XRPL_TOKEN"] } },
    ],
    [
      { name: "{{user1}}", content: { text: "Buy 500 XRP worth of $SOLO.rsoLo2S1kiGeCcn6hCUXVrCpGMWLrRrLZz" } },
      { name: "{{agent}}", content: { text: "Before buying, I'll run a Dioptra risk check on SOLO.", actions: ["CHECK_XRPL_TOKEN"] } },
    ],
  ],
};

/** Reminds the model to check tokens first and, when the message names one, says so. */
export const dioptraGuardProvider: Provider = {
  name: "DIOPTRA_TOKEN_GUARD",
  description: "Policy: check XRPL tokens with Dioptra before trading them.",
  get: async (_runtime: IAgentRuntime, message: Memory, _state: State) => {
    const tok = extractToken(String(message?.content?.text ?? ""));
    const policy = "Before any XRPL swap, buy, or trust line for an issued token, run CHECK_XRPL_TOKEN. Do not proceed if it returns block; tell the user why if it returns warn. " + DISCLAIMER;
    return {
      text: tok ? policy + " The current message mentions " + tok.currency + " issued by " + tok.issuer + "." : policy,
      values: tok ? { dioptraPendingToken: tok.currency + "." + tok.issuer } : {},
    };
  },
};

export const dioptraPlugin: Plugin = {
  name: "dioptra",
  description: "Dioptra XRPL token risk checks (x402, paid in RLUSD; free daily sample without a wallet). " + DISCLAIMER,
  actions: [checkXrplTokenAction],
  providers: [dioptraGuardProvider],
};

export default dioptraPlugin;
