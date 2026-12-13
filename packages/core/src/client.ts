import type { Wallet } from "xrpl";
import {
  DEFAULT_BASE_URL,
  DEFAULT_MAX_RISK_INDEX,
  DEFAULT_WARN_AT_RISK_INDEX,
  DIOPTRA_PAY_TO_MAINNET,
  DISCLAIMER,
  PRICES_RLUSD,
  RLUSD_HEX,
  RLUSD_ISSUER,
} from "./constants.js";
import { DioptraBudgetError, DioptraError, DioptraPaymentRequiredError } from "./errors.js";
import type {
  DioptraResult,
  ExitCapacityReport,
  FlagsReport,
  IssuerChangesReport,
  PaymentRequiredBody,
  PaymentRequirement,
  TokenReport,
  TradeCheck,
} from "./types.js";
import { assertIssuer, isClassicAddress, normalizeCurrency } from "./validate.js";

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** Same shape as x402-xrpl's PaymentHeaderFactory: build the PAYMENT-SIGNATURE value for one requirement. */
export type PaymentHeaderFactory = (req: any, params?: { extensions?: Record<string, unknown> | null; resource?: any }) => Promise<string> | string;

export interface DioptraClientOptions {
  /** Defaults to https://api.dioptraxrpl.com. */
  baseUrl?: string;
  /**
   * The caller's own XRPL wallet (xrpl.js Wallet). Enables paid calls: the kit answers each 402 by signing an
   * RLUSD Payment with x402-xrpl. Without a wallet only free endpoints and the daily free sample work.
   */
  wallet?: Wallet;
  /** "xrpl:0" (mainnet, default) or "xrpl:1" (testnet). Payments for any other network are refused. */
  network?: "xrpl:0" | "xrpl:1";
  /** WebSocket URL used to autofill the payment transaction. Defaults to x402-xrpl's public server for the network. */
  wsUrl?: string;
  /** Refuse any single payment above this many RLUSD. Default 0.02 (the price of a full report). */
  maxPaymentRlusd?: number;
  /** Refuse further payments once this many RLUSD have been paid by this client instance. Default: no limit. */
  sessionBudgetRlusd?: number;
  /** Only pay these addresses. Defaults to Dioptra's published payout when baseUrl is the default; otherwise any. */
  allowedPayTo?: string[];
  /** Custom signer (hardware wallet, remote signer, tests). Passed to x402-xrpl. */
  paymentHeaderFactory?: PaymentHeaderFactory;
  /** Fully custom x402 fetch. Overrides wallet/paymentHeaderFactory. */
  paidFetch?: FetchLike;
  /** Plain fetch used for free calls (and by x402-xrpl). Defaults to globalThis.fetch. */
  fetch?: FetchLike;
  /** Classic address sent as X-Caller-Wallet on /v1/sample (it can only tighten the free limit). */
  callerWallet?: string;
  /** Per-request timeout in ms. Default 60000 (an issuer's first rule-change scan can take ~25 s). */
  timeoutMs?: number;
}

export interface CheckOptions {
  /** Block when the risk index is above this. Default 59 (blocks "high" 60+ and "severe" 80+). */
  maxRiskIndex?: number;
  /** Warn when the risk index is at or above this (and not blocked). Default 40 ("elevated"). */
  warnAtRiskIndex?: number;
  /** Trade size in USD used for the exit-capacity check inside the report. Default 1000. Paid reports only. */
  sizeUsd?: number;
  /** What to return when no reading could be obtained (sample used up, network error, no payment). Default "warn". */
  onUnavailable?: "allow" | "warn" | "block";
  /** What to return when the band is "insufficient_data". Default "warn". */
  onInsufficientData?: "allow" | "warn" | "block";
  /** Use the free daily sample when no wallet is configured. Default true. */
  useFreeSample?: boolean;
}

function decodeB64Json(v: string | null): Record<string, any> | undefined {
  if (!v) return undefined;
  try {
    const bin = atob(v);
    const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
    return JSON.parse(new TextDecoder().decode(bytes));
  } catch {
    return undefined;
  }
}

const RANK = { allow: 0, warn: 1, block: 2 } as const;
const worst = (a: keyof typeof RANK, b: keyof typeof RANK) => (RANK[a] >= RANK[b] ? a : b);

export class DioptraClient {
  readonly baseUrl: string;
  readonly network: "xrpl:0" | "xrpl:1";
  private readonly opts: DioptraClientOptions;
  private readonly plainFetch: FetchLike;
  private paidFetchPromise?: Promise<FetchLike>;
  private spentRlusd = 0;

  constructor(options: DioptraClientOptions = {}) {
    this.opts = options;
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
    this.network = options.network ?? "xrpl:0";
    if (this.network !== "xrpl:0" && this.network !== "xrpl:1") throw new Error("network must be xrpl:0 or xrpl:1");
    const f = options.fetch ?? (globalThis.fetch as FetchLike | undefined);
    if (!f) throw new Error("No fetch available; pass options.fetch.");
    this.plainFetch = f;
    if (options.callerWallet && !isClassicAddress(options.callerWallet)) throw new Error("callerWallet must be a classic XRPL address.");
  }

  /** True when the client can pay for priced endpoints. */
  get canPay(): boolean {
    return Boolean(this.opts.paidFetch || this.opts.wallet || this.opts.paymentHeaderFactory);
  }

  /** RLUSD paid by this client instance so far. */
  get spent(): number {
    return Math.round(this.spentRlusd * 1e6) / 1e6;
  }

  // ---------- free endpoints ----------

  /** Prices, payment asset and payee (/.well-known/x402). */
  discovery(): Promise<DioptraResult<Record<string, unknown>>> {
    return this.free("/.well-known/x402");
  }
  methodology(): Promise<DioptraResult<Record<string, unknown>>> {
    return this.free("/v1/methodology");
  }
  /** Ed25519 public keys used to sign readings. */
  keys(): Promise<DioptraResult<Record<string, unknown>>> {
    return this.free("/v1/keys");
  }
  trackRecord(): Promise<DioptraResult<Record<string, unknown>>> {
    return this.free("/v1/track-record");
  }

  /** One free full report per caller per UTC day. A second call the same day throws DioptraError (429, free_sample_used). */
  async sample(currency: string, issuer: string): Promise<DioptraResult<TokenReport>> {
    const headers: Record<string, string> = {};
    if (this.opts.callerWallet) headers["X-Caller-Wallet"] = this.opts.callerWallet;
    const r = await this.free<TokenReport>("/v1/sample", { currency: normalizeCurrency(currency), issuer: assertIssuer(issuer) }, headers);
    return { ...r, source: "sample" };
  }

  // ---------- paid endpoints ----------

  /** Issuer powers, frozen trust lines, name-imitation check. $0.005. */
  flags(currency: string, issuer: string): Promise<DioptraResult<FlagsReport>> {
    return this.paid("/v1/token/flags", { currency: normalizeCurrency(currency), issuer: assertIssuer(issuer) });
  }

  /** Size convertible to XRP within 1/2/5% price impact, AMM + order book. $0.01. */
  exitCapacity(currency: string, issuer: string, o: { sizesUsd?: number[]; direction?: "exit" | "entry" } = {}): Promise<DioptraResult<ExitCapacityReport>> {
    const q: Record<string, string> = { currency: normalizeCurrency(currency), issuer: assertIssuer(issuer) };
    if (o.sizesUsd?.length) q.sizes_usd = o.sizesUsd.join(",");
    if (o.direction) q.direction = o.direction;
    return this.paid("/v1/token/exit-capacity", q);
  }

  /** Issuer rule-change history with tx hashes and a coverage note. $0.01. */
  issuerChanges(issuer: string, o: { limit?: number; sinceDays?: number } = {}): Promise<DioptraResult<IssuerChangesReport>> {
    const q: Record<string, string> = { issuer: assertIssuer(issuer) };
    if (o.limit != null) q.limit = String(o.limit);
    if (o.sinceDays != null) q.since_days = String(o.sinceDays);
    return this.paid("/v1/issuer/changes", q);
  }

  /** Full report: 12 weighted checks, 0-100 risk index, every reason listed. $0.02. */
  report(currency: string, issuer: string, o: { sizeUsd?: number; include?: string[] } = {}): Promise<DioptraResult<TokenReport>> {
    const q: Record<string, string> = { currency: normalizeCurrency(currency), issuer: assertIssuer(issuer) };
    if (o.sizeUsd != null) q.size_usd = String(o.sizeUsd);
    if (o.include?.length) q.include = o.include.join(",");
    return this.paid("/v1/token/report", q);
  }

  /** Paid report when a wallet is configured, otherwise the free daily sample. */
  reportOrSample(currency: string, issuer: string, o: { sizeUsd?: number } = {}): Promise<DioptraResult<TokenReport>> {
    return this.canPay ? this.report(currency, issuer, o) : this.sample(currency, issuer);
  }

  // ---------- the guard ----------

  /**
   * Check a token before trading it or opening a trust line. Returns allow, warn or block with reasons.
   * Never throws for API or payment problems: those become onUnavailable (default "warn") with the reason.
   * Throws only for invalid input.
   */
  async checkTokenBeforeTrade(currency: string, issuer: string, o: CheckOptions = {}): Promise<TradeCheck> {
    const cur = normalizeCurrency(currency);
    const iss = assertIssuer(issuer);
    const maxRisk = o.maxRiskIndex ?? DEFAULT_MAX_RISK_INDEX;
    const warnAt = o.warnAtRiskIndex ?? Math.min(DEFAULT_WARN_AT_RISK_INDEX, maxRisk);
    const unavailable = (reason: string): TradeCheck => ({
      decision: o.onUnavailable ?? "warn",
      reasons: ["No Dioptra reading was available: " + reason],
      riskIndex: null,
      band: null,
      source: "unavailable",
      disclaimer: DISCLAIMER,
    });

    let res: DioptraResult<TokenReport>;
    try {
      if (this.canPay) res = await this.report(cur, iss, o.sizeUsd != null ? { sizeUsd: o.sizeUsd } : {});
      else if (o.useFreeSample ?? true) res = await this.sample(cur, iss);
      else return unavailable("no wallet is configured for paid reports and the free sample is turned off.");
    } catch (e) {
      if (e instanceof DioptraError && e.code === "free_sample_used")
        return unavailable("today's free sample is used up. Configure a wallet to pay $0.02 per report.");
      return unavailable(e instanceof Error ? e.message : String(e));
    }

    const rep = res.data;
    const rd = rep.reading;
    const reasons: string[] = [];
    let decision: TradeCheck["decision"] = "allow";

    if (rd.band === "insufficient_data") {
      decision = worst(decision, o.onInsufficientData ?? "warn");
      reasons.push("Not enough of the 12 checks could be evaluated to give a reliable risk index.");
    }
    if (typeof rd.risk_index === "number") {
      if (rd.risk_index > maxRisk) {
        decision = "block";
        reasons.push("Risk index " + rd.risk_index + " (" + rd.band + ") is above the limit of " + maxRisk + ".");
      } else if (rd.risk_index >= warnAt) {
        decision = worst(decision, "warn");
        reasons.push("Risk index " + rd.risk_index + " (" + rd.band + ") is at or above the warning level of " + warnAt + ".");
      }
    }
    for (const f of rd.floors_applied ?? []) if (f?.reason) reasons.push(String(f.reason));
    for (const d of rep.drivers ?? []) if (d?.finding) reasons.push(d.finding);
    if (rd.headline) reasons.unshift(rd.headline);

    return {
      decision,
      reasons: [...new Set(reasons)],
      riskIndex: rd.risk_index ?? null,
      band: rd.band ?? null,
      confidence: rd.confidence,
      headline: rd.headline,
      source: res.source === "paid" ? "paid" : "sample",
      readingId: rep.proof?.reading_id,
      ledgerIndex: rep.proof?.ledger_index,
      paymentTx: res.paymentTx,
      report: rep,
      disclaimer: DISCLAIMER,
    };
  }

  // ---------- internals ----------

  private url(path: string, query?: Record<string, string>): string {
    const u = new URL(this.baseUrl + path);
    for (const [k, v] of Object.entries(query ?? {})) u.searchParams.set(k, v);
    return u.toString();
  }

  private init(headers: Record<string, string> = {}): RequestInit {
    const init: RequestInit = { method: "GET", headers: { Accept: "application/json", ...headers } };
    const t = this.opts.timeoutMs ?? 60_000;
    if (typeof AbortSignal !== "undefined" && "timeout" in AbortSignal) init.signal = AbortSignal.timeout(t);
    return init;
  }

  private async free<T = Record<string, unknown>>(path: string, query?: Record<string, string>, headers?: Record<string, string>): Promise<DioptraResult<T>> {
    const r = await this.plainFetch(this.url(path, query), this.init(headers));
    return { data: await this.body<T>(r), source: "free" };
  }

  /** Accept only RLUSD on the configured network, to an allowed payee, within the per-call cap. */
  private acceptable(a: Record<string, any>): boolean {
    const cap = this.opts.maxPaymentRlusd ?? PRICES_RLUSD["/v1/token/report"];
    const allowed = this.opts.allowedPayTo ?? (this.baseUrl === DEFAULT_BASE_URL && this.network === "xrpl:0" ? [DIOPTRA_PAY_TO_MAINNET] : undefined);
    const amt = Number(a.amount);
    return (
      a.scheme === "exact" &&
      a.network === this.network &&
      String(a.asset).toUpperCase() === RLUSD_HEX &&
      a.extra?.issuer === RLUSD_ISSUER[this.network] &&
      Number.isFinite(amt) && amt > 0 && amt <= cap + 1e-12 &&
      (!allowed || allowed.includes(String(a.payTo)))
    );
  }

  private async getPaidFetch(): Promise<FetchLike> {
    if (this.opts.paidFetch) return this.opts.paidFetch;
    if (!this.paidFetchPromise) {
      this.paidFetchPromise = (async () => {
        const { x402Fetch } = await import("x402-xrpl");
        const wallet = this.opts.wallet ?? ({} as Wallet); // a paymentHeaderFactory alone does not need a wallet
        const selector = (accepts: Array<Record<string, unknown>>) => {
          const ok = accepts.find((a) => this.acceptable(a));
          if (!ok) throw new Error("no_acceptable_payment_requirement");
          return ok;
        };
        return x402Fetch({
          wallet,
          network: this.network,
          wsUrl: this.opts.wsUrl,
          paymentRequirementsSelector: selector,
          paymentHeaderFactory: this.opts.paymentHeaderFactory as any,
          fetchImpl: this.plainFetch as typeof fetch,
        }) as FetchLike;
      })();
    }
    return this.paidFetchPromise;
  }

  private async paid<T>(path: string, query: Record<string, string>): Promise<DioptraResult<T>> {
    const listPrice = PRICES_RLUSD[path] ?? 0;
    const url = this.url(path, query);
    if (!this.canPay) {
      const r = await this.plainFetch(url, this.init());
      if (r.status === 402) {
        throw new DioptraPaymentRequiredError(
          path + " is a paid endpoint ($" + listPrice + "). Configure a wallet, or pay the attached x402 requirements with your own client.",
          (await r.json().catch(() => undefined)) as PaymentRequiredBody | undefined,
        );
      }
      return { data: await this.body<T>(r), source: "free" };
    }
    const cap = this.opts.maxPaymentRlusd ?? PRICES_RLUSD["/v1/token/report"];
    if (listPrice > cap + 1e-12) throw new DioptraBudgetError(path + " costs " + listPrice + " RLUSD, above maxPaymentRlusd " + cap + ".");
    const budget = this.opts.sessionBudgetRlusd;
    if (budget != null && this.spentRlusd + listPrice > budget + 1e-12)
      throw new DioptraBudgetError("Session budget of " + budget + " RLUSD would be exceeded (spent " + this.spent + ").");

    const pf = await this.getPaidFetch();
    const r = await pf(url, this.init());
    if (r.status === 402) {
      const body = (await r.json().catch(() => undefined)) as PaymentRequiredBody | undefined;
      const offered = body?.accepts?.[0] as PaymentRequirement | undefined;
      const why = body?.accepts?.some((a) => this.acceptable(a as any))
        ? (body?.error ?? "the payment was not accepted")
        : "the offered terms were refused (" + (offered ? offered.amount + " of " + offered.asset + " on " + offered.network + " to " + offered.payTo : "no terms") + ")";
      throw new DioptraPaymentRequiredError("Payment not completed: " + why + ".", body);
    }
    const data = await this.body<T>(r);
    const settle = decodeB64Json(r.headers.get("PAYMENT-RESPONSE"));
    this.spentRlusd += listPrice;
    return { data, source: "paid", paymentTx: settle?.transaction, payer: settle?.payer, amountRlusd: String(listPrice) };
  }

  private async body<T>(r: Response): Promise<T> {
    const text = await r.text();
    let json: any;
    try {
      json = text ? JSON.parse(text) : {};
    } catch {
      throw new DioptraError(r.status, "bad_response", "Dioptra returned a non-JSON response (HTTP " + r.status + ").");
    }
    if (!r.ok) {
      const e = json?.error ?? {};
      const ra = Number(r.headers.get("Retry-After"));
      throw new DioptraError(r.status, e.code ?? "http_" + r.status, e.message ?? "HTTP " + r.status, Number.isFinite(ra) ? ra : undefined);
    }
    return json as T;
  }
}
