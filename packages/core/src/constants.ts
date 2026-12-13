export const DEFAULT_BASE_URL = "https://api.dioptraxrpl.com";

export const DISCLAIMER = "Risk data, not financial advice.";

/** RLUSD currency code (hex of "RLUSD"). */
export const RLUSD_HEX = "524C555344000000000000000000000000000000";

/** Official RLUSD issuers. */
export const RLUSD_ISSUER: Record<string, string> = {
  "xrpl:0": "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De",
  "xrpl:1": "rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG",
};

/** Dioptra's mainnet payout address, as published in https://api.dioptraxrpl.com/.well-known/x402. */
export const DIOPTRA_PAY_TO_MAINNET = "rJaKCVGA9YKVbQADKfVSFLQANyQkZeBzjb";

/** List prices in RLUSD (1 RLUSD = 1 USD). The live 402 is authoritative; these drive the kit's budget checks. */
export const PRICES_RLUSD: Record<string, number> = {
  "/v1/token/flags": 0.005,
  "/v1/token/exit-capacity": 0.01,
  "/v1/issuer/changes": 0.01,
  "/v1/token/report": 0.02,
};

export const DEFAULT_MAX_RISK_INDEX = 59; // block "high" (60+) and "severe" (80+)
export const DEFAULT_WARN_AT_RISK_INDEX = 40; // warn on "elevated" (40-59)
