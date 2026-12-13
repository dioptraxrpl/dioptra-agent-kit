import { afterEach, describe, expect, it, vi } from "vitest";
import { Wallet } from "xrpl";
import { DioptraClient, DIOPTRA_PAY_TO_MAINNET, RLUSD_HEX, RLUSD_ISSUER } from "@dioptraxrpl/core";
import plugin, { checkXrplTokenAction, dioptraGuardProvider, formatCheck, getDioptraClient, guardTrade, setDioptraClient } from "../src/index.js";

const ISSUER = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
const report = (risk: number, band: string) => ({
  asset: { currency: RLUSD_HEX, issuer: ISSUER },
  reading: { risk_index: risk, band, confidence: "high", headline: band + " concern (" + risk + " of 100).", floors_applied: [] },
  drivers: [{ check_id: "clawback", points: 8, finding: "The issuer has enabled clawback." }],
  proof: { reading_id: "r-1", ledger_index: 100, ledger_hash: "H", as_of: "2026-12-13T00:00:00Z", data_hash: "d", signature: "s", key_id: "k" },
});
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function runtime(settings: Record<string, string> = {}) {
  return { agentId: "a", getSetting: (k: string) => settings[k] ?? null } as any;
}
const msg = (text: string) => ({ content: { text } }) as any;

afterEach(() => vi.unstubAllGlobals());

describe("ElizaOS plugin", () => {
  it("exports a plugin with the action and provider", () => {
    expect(plugin.name).toBe("dioptra");
    expect(plugin.actions?.[0].name).toBe("CHECK_XRPL_TOKEN");
    expect(plugin.providers?.[0].name).toBe("DIOPTRA_TOKEN_GUARD");
  });

  it("validate only fires when a token is in the message", async () => {
    expect(await checkXrplTokenAction.validate(runtime(), msg("is RLUSD " + ISSUER + " ok?"))).toBe(true);
    expect(await checkXrplTokenAction.validate(runtime(), msg("good morning"))).toBe(false);
  });

  it("without a seed the handler uses the free sample and reports block", async () => {
    const fetch = vi.fn(async () => json(200, report(72, "high")));
    vi.stubGlobal("fetch", fetch);
    const rt = runtime();
    const cb = vi.fn(async () => []);
    const res: any = await checkXrplTokenAction.handler(rt, msg("Is RLUSD " + ISSUER + " safe?"), undefined, undefined, cb);
    expect(String(fetch.mock.calls[0][0])).toContain("/v1/sample");
    expect(res.success).toBe(true);
    expect(res.values.dioptraDecision).toBe("block");
    expect(cb.mock.calls[0][0].text).toMatch(/^Do not trade/);
    expect(cb.mock.calls[0][0].text).toContain("Risk data, not financial advice.");
    expect(getDioptraClient(rt).canPay).toBe(false);
  });

  it("settings change the thresholds", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => json(200, report(30, "moderate"))));
    const check = await guardTrade(runtime({ DIOPTRA_MAX_RISK_INDEX: "25" }), "RLUSD", ISSUER);
    expect(check.decision).toBe("block");
  });

  it("a configured seed enables paid calls (mocked signer, no real payment)", async () => {
    const rt = runtime();
    const paid: boolean[] = [];
    const fetch = vi.fn(async (_u: any, init?: RequestInit) => {
      const has = new Headers(init?.headers).has("PAYMENT-SIGNATURE");
      paid.push(has);
      if (!has) return json(402, { x402Version: 2, resource: { url: "https://api.dioptraxrpl.com/v1/token/report" }, accepts: [{ scheme: "exact", network: "xrpl:0", amount: "0.02", asset: RLUSD_HEX, payTo: DIOPTRA_PAY_TO_MAINNET, maxTimeoutSeconds: 600, extra: { issuer: RLUSD_ISSUER["xrpl:0"] } }] });
      return json(200, report(10, "low"), { "PAYMENT-RESPONSE": btoa(JSON.stringify({ transaction: "AB".repeat(32) })) });
    });
    setDioptraClient(rt, new DioptraClient({ fetch, paymentHeaderFactory: async () => "SIGNED" }));
    const res: any = await checkXrplTokenAction.handler(rt, msg("buy $RLUSD." + ISSUER), undefined, undefined, undefined);
    expect(paid).toEqual([false, true]);
    expect(res.values.dioptraDecision).toBe("allow");
    expect(res.data.dioptra.paymentTx).toBe("AB".repeat(32));
  });

  it("builds a paying client from DIOPTRA_WALLET_SEED without contacting the network", () => {
    const throwaway = Wallet.generate(); // generated in memory for this test, never funded or stored
    const c = getDioptraClient(runtime({ DIOPTRA_WALLET_SEED: throwaway.seed!, DIOPTRA_NETWORK: "xrpl:1" }));
    expect(c.canPay).toBe(true);
    expect(c.network).toBe("xrpl:1");
  });

  it("provider adds the policy and the token in the message", async () => {
    const r: any = await dioptraGuardProvider.get(runtime(), msg("swap into SOLO rsoLo2S1kiGeCcn6hCUXVrCpGMWLrRrLZz"), {} as any);
    expect(r.text).toContain("CHECK_XRPL_TOKEN");
    expect(r.values.dioptraPendingToken).toBe("SOLO.rsoLo2S1kiGeCcn6hCUXVrCpGMWLrRrLZz");
  });

  it("formatCheck handles an unavailable reading", () => {
    const t = formatCheck({ decision: "warn", reasons: ["No Dioptra reading was available: x"], riskIndex: null, band: null, source: "unavailable", disclaimer: "Risk data, not financial advice." });
    expect(t).toMatch(/^Caution — no reading/);
  });
});
