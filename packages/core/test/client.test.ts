import { describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import {
  DioptraClient,
  DioptraBudgetError,
  DioptraError,
  DioptraPaymentRequiredError,
  extractToken,
  normalizeCurrency,
  DIOPTRA_PAY_TO_MAINNET,
  RLUSD_HEX,
  RLUSD_ISSUER,
} from "../src/index.js";

const HIGH = JSON.parse(readFileSync(new URL("./fixtures/report-high.json", import.meta.url), "utf8"));
const ISSUER = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De";

function withReading(r: Partial<typeof HIGH.reading>, drivers = HIGH.drivers) {
  return { ...HIGH, reading: { ...HIGH.reading, ...r }, drivers };
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...headers } });

function req402(amount = "0.02", over: Record<string, unknown> = {}) {
  return {
    x402Version: 2,
    resource: { url: "https://api.dioptraxrpl.com/v1/token/report" },
    accepts: [{ scheme: "exact", network: "xrpl:0", amount, asset: RLUSD_HEX, payTo: DIOPTRA_PAY_TO_MAINNET, maxTimeoutSeconds: 600, extra: { issuer: RLUSD_ISSUER["xrpl:0"], invoiceId: "ABC", sourceTag: 20260601 }, ...over }],
    error: "PAYMENT-SIGNATURE header is required",
  };
}
const settleHeader = btoa(JSON.stringify({ success: true, transaction: "F".repeat(64), network: "xrpl:0", payer: "rPayer" }));

/** A fake Dioptra server: 402 without PAYMENT-SIGNATURE, 200 with it. */
function fakeServer(body: unknown, opts: { amount?: string; over?: Record<string, unknown> } = {}) {
  const calls: { url: string; paid: boolean }[] = [];
  const fetch = vi.fn(async (input: any, init?: RequestInit) => {
    const url = String(input);
    const h = new Headers(init?.headers);
    const paid = h.has("PAYMENT-SIGNATURE");
    calls.push({ url, paid });
    if (url.includes("/v1/sample")) return json(200, body);
    if (!paid) return json(402, req402(opts.amount, opts.over));
    return json(200, body, { "PAYMENT-RESPONSE": settleHeader });
  });
  return { fetch, calls };
}

describe("free sample (no wallet)", () => {
  it("checkTokenBeforeTrade uses /v1/sample and blocks a high-risk token", async () => {
    const s = fakeServer(HIGH);
    const c = new DioptraClient({ fetch: s.fetch });
    const r = await c.checkTokenBeforeTrade("RLUSD", ISSUER);
    expect(s.calls[0].url).toContain("/v1/sample?currency=524C555344000000000000000000000000000000&issuer=" + ISSUER);
    expect(r.decision).toBe("block");
    expect(r.source).toBe("sample");
    expect(r.riskIndex).toBe(69);
    expect(r.reasons[0]).toMatch(/High concern/);
    expect(r.reasons.some((x) => x.includes("clawback"))).toBe(true);
    expect(r.disclaimer).toBe("Risk data, not financial advice.");
  });

  it("sends X-Caller-Wallet when configured", async () => {
    const s = fakeServer(HIGH);
    await new DioptraClient({ fetch: s.fetch, callerWallet: ISSUER }).sample("USD", ISSUER);
    const init = s.fetch.mock.calls[0][1] as RequestInit;
    expect(new Headers(init.headers).get("X-Caller-Wallet")).toBe(ISSUER);
  });

  it("returns warn (onUnavailable default) when the sample is used up", async () => {
    const fetch = vi.fn(async () => json(429, { error: { code: "free_sample_used", message: "One free sample per caller per UTC day.", charged: false } }, { "Retry-After": "3600" }));
    const r = await new DioptraClient({ fetch }).checkTokenBeforeTrade("USD", ISSUER);
    expect(r.decision).toBe("warn");
    expect(r.source).toBe("unavailable");
    expect(r.reasons[0]).toMatch(/free sample is used up/);
  });

  it("onUnavailable: block fails closed", async () => {
    const fetch = vi.fn(async () => { throw new Error("network down"); });
    const r = await new DioptraClient({ fetch }).checkTokenBeforeTrade("USD", ISSUER, { onUnavailable: "block" });
    expect(r.decision).toBe("block");
    expect(r.reasons[0]).toMatch(/network down/);
  });

  it("paid endpoint without a wallet throws DioptraPaymentRequiredError with the 402 body", async () => {
    const s = fakeServer(HIGH);
    const c = new DioptraClient({ fetch: s.fetch });
    const e = await c.flags("USD", ISSUER).catch((x) => x);
    expect(e).toBeInstanceOf(DioptraPaymentRequiredError);
    expect(e.paymentRequired.accepts[0].payTo).toBe(DIOPTRA_PAY_TO_MAINNET);
  });

  it("surfaces API errors as DioptraError", async () => {
    const fetch = vi.fn(async () => json(400, { error: { code: "invalid_issuer", message: "bad", charged: false } }));
    const e = await new DioptraClient({ fetch }).sample("USD", ISSUER).catch((x) => x);
    expect(e).toBeInstanceOf(DioptraError);
    expect(e.code).toBe("invalid_issuer");
  });
});

describe("paid flow (402 -> pay -> retry), mocked signer, no real payment", () => {
  const signer = vi.fn(async () => "MOCK_SIGNED_PAYMENT");

  it("pays the 402 with x402-xrpl and returns the settlement tx", async () => {
    const s = fakeServer(withReading({ risk_index: 12, band: "low", headline: "Low concern (12 of 100)." }, []));
    const c = new DioptraClient({ fetch: s.fetch, paymentHeaderFactory: signer });
    const r = await c.checkTokenBeforeTrade("RLUSD", ISSUER, { sizeUsd: 5000 });
    expect(s.calls.map((x) => x.paid)).toEqual([false, true]);
    expect(s.calls[0].url).toContain("/v1/token/report?");
    expect(s.calls[0].url).toContain("size_usd=5000");
    expect(signer).toHaveBeenCalledTimes(1);
    expect(r.decision).toBe("allow");
    expect(r.source).toBe("paid");
    expect(r.paymentTx).toBe("F".repeat(64));
    expect(c.spent).toBe(0.02);
  });

  it("warns in the elevated band", async () => {
    const s = fakeServer(withReading({ risk_index: 45, band: "elevated", headline: "Elevated." }, []));
    const r = await new DioptraClient({ fetch: s.fetch, paymentHeaderFactory: signer }).checkTokenBeforeTrade("USD", ISSUER);
    expect(r.decision).toBe("warn");
  });

  it("respects a custom maxRiskIndex", async () => {
    const s = fakeServer(withReading({ risk_index: 25, band: "moderate", headline: "Moderate." }, []));
    const r = await new DioptraClient({ fetch: s.fetch, paymentHeaderFactory: signer }).checkTokenBeforeTrade("USD", ISSUER, { maxRiskIndex: 20 });
    expect(r.decision).toBe("block");
  });

  it("insufficient_data warns by default", async () => {
    const s = fakeServer(withReading({ risk_index: 10, band: "insufficient_data", headline: "Insufficient data." }, []));
    const r = await new DioptraClient({ fetch: s.fetch, paymentHeaderFactory: signer }).checkTokenBeforeTrade("USD", ISSUER);
    expect(r.decision).toBe("warn");
  });

  it("refuses to pay a different payee", async () => {
    const s = fakeServer(HIGH, { over: { payTo: "rEvi1ueyHVt9HnPRbcXWnmyBHBeBfsBGr5" } });
    const signer2 = vi.fn(async () => "X");
    const e = await new DioptraClient({ fetch: s.fetch, paymentHeaderFactory: signer2 }).flags("USD", ISSUER).catch((x) => x);
    expect(e).toBeInstanceOf(DioptraPaymentRequiredError);
    expect(e.message).toMatch(/refused/);
    expect(signer2).not.toHaveBeenCalled();
    expect(s.calls.every((x) => !x.paid)).toBe(true);
  });

  it("refuses a non-RLUSD asset or the wrong network", async () => {
    for (const over of [{ asset: "XRP" }, { network: "xrpl:1" }, { extra: { issuer: "rEvi1ueyHVt9HnPRbcXWnmyBHBeBfsBGr5" } }]) {
      const s = fakeServer(HIGH, { over });
      const e = await new DioptraClient({ fetch: s.fetch, paymentHeaderFactory: signer }).flags("USD", ISSUER).catch((x) => x);
      expect(e).toBeInstanceOf(DioptraPaymentRequiredError);
    }
  });

  it("refuses a price above maxPaymentRlusd", async () => {
    const s = fakeServer(HIGH, { amount: "5" });
    const e = await new DioptraClient({ fetch: s.fetch, paymentHeaderFactory: signer }).report("USD", ISSUER).catch((x) => x);
    expect(e).toBeInstanceOf(DioptraPaymentRequiredError);
    const e2 = await new DioptraClient({ fetch: s.fetch, paymentHeaderFactory: signer, maxPaymentRlusd: 0.01 }).report("USD", ISSUER).catch((x) => x);
    expect(e2).toBeInstanceOf(DioptraBudgetError);
  });

  it("enforces the session budget", async () => {
    const s = fakeServer(HIGH);
    const c = new DioptraClient({ fetch: s.fetch, paymentHeaderFactory: signer, sessionBudgetRlusd: 0.03 });
    await c.report("USD", ISSUER);
    const e = await c.report("USD", ISSUER).catch((x) => x);
    expect(e).toBeInstanceOf(DioptraBudgetError);
    expect(c.spent).toBe(0.02);
  });

  it("passes endpoint parameters through", async () => {
    const s = fakeServer({ asset: {}, capacity: [] });
    const c = new DioptraClient({ fetch: s.fetch, paymentHeaderFactory: signer });
    await c.exitCapacity("USD", ISSUER, { sizesUsd: [1000, 100000], direction: "entry" });
    await c.issuerChanges(ISSUER, { limit: 50, sinceDays: 90 });
    expect(s.calls[0].url).toContain("sizes_usd=1000%2C100000");
    expect(s.calls[0].url).toContain("direction=entry");
    expect(s.calls[2].url).toContain("/v1/issuer/changes?issuer=" + ISSUER + "&limit=50&since_days=90");
  });

  it("any other base URL pays any payee only if allowedPayTo is unset; can be pinned", async () => {
    const s = fakeServer(HIGH, { over: { payTo: "rLocalTestPayee1111111111111111" } });
    const e = await new DioptraClient({ baseUrl: "http://localhost:8402", fetch: s.fetch, paymentHeaderFactory: signer, allowedPayTo: [DIOPTRA_PAY_TO_MAINNET] }).flags("USD", ISSUER).catch((x) => x);
    expect(e).toBeInstanceOf(DioptraPaymentRequiredError);
  });
});

describe("input helpers", () => {
  it("normalizes currencies", () => {
    expect(normalizeCurrency("USD")).toBe("USD");
    expect(normalizeCurrency("$RLUSD")).toBe(RLUSD_HEX);
    expect(normalizeCurrency(RLUSD_HEX.toLowerCase())).toBe(RLUSD_HEX);
    expect(() => normalizeCurrency("XRP")).toThrow();
  });
  it("rejects bad issuers before any request", async () => {
    const fetch = vi.fn();
    await expect(new DioptraClient({ fetch }).checkTokenBeforeTrade("USD", "not-an-address")).rejects.toThrow(/issuer/);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("extracts tokens from chat text", () => {
    expect(extractToken("is RLUSD rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De safe?")).toEqual({ currency: "RLUSD", issuer: ISSUER });
    expect(extractToken("check $SOLO.rsoLo2S1kiGeCcn6hCUXVrCpGMWLrRrLZz")).toEqual({ currency: "SOLO", issuer: "rsoLo2S1kiGeCcn6hCUXVrCpGMWLrRrLZz" });
    expect(extractToken("currency=" + RLUSD_HEX + " issuer=" + ISSUER)).toEqual({ currency: RLUSD_HEX, issuer: ISSUER });
    expect(extractToken("hello there")).toBeNull();
  });
});
