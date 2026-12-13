import { describe, expect, it, vi } from "vitest";
import { DIOPTRA_PAY_TO_MAINNET, RLUSD_HEX, RLUSD_ISSUER } from "@dioptraxrpl/core";
import { dioptraTools } from "../src/index.js";

const ISSUER = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });
const report = (risk: number, band: string) => ({
  asset: { currency: RLUSD_HEX, issuer: ISSUER },
  reading: { risk_index: risk, band, headline: band + " (" + risk + ")", floors_applied: [] },
  drivers: [{ check_id: "lp_lock", points: 10, finding: "0% of LP tokens are locked." }],
  proof: { reading_id: "r-9", ledger_index: 1 },
});
const opts = { toolCallId: "t1", messages: [] } as any;

describe("Vercel AI SDK tools", () => {
  it("without a wallet exposes only the guard, backed by the free sample", async () => {
    const fetch = vi.fn(async () => json(200, report(85, "severe")));
    const tools = dioptraTools({ fetch });
    expect(Object.keys(tools)).toEqual(["checkXrplTokenBeforeTrade"]);
    const out: any = await tools.checkXrplTokenBeforeTrade.execute!({ currency: "RLUSD", issuer: ISSUER }, opts);
    expect(String(fetch.mock.calls[0][0])).toContain("/v1/sample");
    expect(out.decision).toBe("block");
    expect(out.report).toBeUndefined();
    expect(out.topChecks[0].check_id).toBe("lp_lock");
    expect(out.disclaimer).toBe("Risk data, not financial advice.");
  });

  it("input schema rejects a bad issuer", () => {
    const tools = dioptraTools({ fetch: vi.fn() });
    const schema: any = tools.checkXrplTokenBeforeTrade.inputSchema;
    expect(schema.safeParse({ currency: "USD", issuer: "nope" }).success).toBe(false);
    expect(schema.safeParse({ currency: "USD", issuer: ISSUER }).success).toBe(true);
  });

  it("with a signer exposes the paid tools and pays through x402 (mocked, no real payment)", async () => {
    const seen: boolean[] = [];
    const fetch = vi.fn(async (_u: any, init?: RequestInit) => {
      const paid = new Headers(init?.headers).has("PAYMENT-SIGNATURE");
      seen.push(paid);
      if (!paid) return json(402, { x402Version: 2, resource: { url: "u" }, accepts: [{ scheme: "exact", network: "xrpl:0", amount: "0.005", asset: RLUSD_HEX, payTo: DIOPTRA_PAY_TO_MAINNET, maxTimeoutSeconds: 600, extra: { issuer: RLUSD_ISSUER["xrpl:0"] } }] });
      return json(200, { asset: { currency: "USD", issuer: ISSUER }, findings: [] }, { "PAYMENT-RESPONSE": btoa(JSON.stringify({ transaction: "C".repeat(64) })) });
    });
    const tools: any = dioptraTools({ fetch, paymentHeaderFactory: async () => "SIGNED" });
    expect(Object.keys(tools).sort()).toEqual(["checkXrplTokenBeforeTrade", "getXrplExitCapacity", "getXrplIssuerChanges", "getXrplTokenFlags", "getXrplTokenReport"]);
    const out = await tools.getXrplTokenFlags.execute({ currency: "USD", issuer: ISSUER }, opts);
    expect(seen).toEqual([false, true]);
    expect(out.findings).toEqual([]);
  });

  it("applies check defaults", async () => {
    const tools = dioptraTools({ fetch: vi.fn(async () => json(200, report(30, "moderate"))), check: { maxRiskIndex: 20 } });
    const out: any = await tools.checkXrplTokenBeforeTrade.execute!({ currency: "USD", issuer: ISSUER }, opts);
    expect(out.decision).toBe("block");
  });
});
