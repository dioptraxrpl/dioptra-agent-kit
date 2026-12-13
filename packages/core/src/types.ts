/** Shapes returned by the Dioptra API (v1). Only the fields the kit relies on are typed; everything else passes through. */

export type Band = "low" | "moderate" | "elevated" | "high" | "severe" | "insufficient_data";

export interface Asset {
  currency: string;
  currency_display?: string;
  issuer: string;
}

export interface Proof {
  reading_id: string;
  ledger_index: number;
  ledger_hash: string;
  as_of: string;
  data_hash: string;
  signature: string;
  key_id: string;
  [k: string]: unknown;
}

export interface Meta {
  api_version: string;
  methodology_version?: string;
  network?: string;
  testnet?: boolean;
  disclaimer?: string;
  [k: string]: unknown;
}

export interface Driver {
  check_id: string;
  points: number;
  finding: string;
}

export interface Reading {
  risk_index: number;
  risk_index_before_floors?: number;
  band: Band;
  confidence?: string;
  data_completeness_pct?: number;
  headline: string;
  floors_applied?: Array<{ reason?: string; [k: string]: unknown }>;
  context?: string;
  context_reason?: string;
}

export interface TokenReport {
  asset: Asset;
  reading: Reading;
  drivers?: Driver[];
  checks?: Array<Record<string, unknown>>;
  unknowns?: Array<{ item: string; reason: string }>;
  proof?: Proof;
  meta?: Meta;
  [k: string]: unknown;
}

export interface FlagsReport {
  asset: Asset;
  findings?: Array<{ id: string; label: string; state: string; significance: string; plain_english: string }>;
  proof?: Proof;
  meta?: Meta;
  [k: string]: unknown;
}

export type ExitCapacityReport = { asset: Asset; capacity?: Array<Record<string, unknown>>; proof?: Proof; meta?: Meta; [k: string]: unknown };
export type IssuerChangesReport = { issuer?: string; changes?: Array<Record<string, unknown>>; proof?: Proof; meta?: Meta; [k: string]: unknown };

/** One entry of a 402 body's accepts[] (x402 v2). */
export interface PaymentRequirement {
  scheme: string;
  network: string;
  amount: string;
  asset: string;
  payTo: string;
  maxTimeoutSeconds?: number;
  extra?: { issuer?: string; invoiceId?: string; sourceTag?: number; [k: string]: unknown };
}

export interface PaymentRequiredBody {
  x402Version: number;
  resource?: { url: string; description?: string; mimeType?: string };
  accepts: PaymentRequirement[];
  error?: string;
}

/** Every call returns the body plus how it was obtained. */
export interface DioptraResult<T> {
  data: T;
  /** "paid" = settled x402 call, "sample" = the free daily sample, "free" = a free endpoint. */
  source: "paid" | "sample" | "free";
  /** XRPL hash of the settlement transaction, when paid. */
  paymentTx?: string;
  payer?: string;
  /** RLUSD amount of the requirement that was paid, when known. */
  amountRlusd?: string;
}

export type Decision = "allow" | "warn" | "block";

export interface TradeCheck {
  decision: Decision;
  /** Plain-English reasons, most important first. */
  reasons: string[];
  riskIndex: number | null;
  band: Band | null;
  confidence?: string;
  headline?: string;
  source: "paid" | "sample" | "unavailable";
  readingId?: string;
  ledgerIndex?: number;
  paymentTx?: string;
  /** The full report the decision was made from, if any. */
  report?: TokenReport;
  disclaimer: string;
}
