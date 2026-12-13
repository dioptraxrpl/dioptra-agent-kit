// DIOPTRA_WALLET_SEED=... npx tsx examples/paid-report.ts
// Uses a dedicated wallet that holds a little RLUSD. Each report costs 0.02 RLUSD. Never commit the seed.
import { Wallet } from "xrpl";
import { DioptraClient } from "@dioptraxrpl/core";

const seed = process.env.DIOPTRA_WALLET_SEED;
if (!seed) throw new Error("Set DIOPTRA_WALLET_SEED (a dedicated wallet with a little RLUSD).");

const dioptra = new DioptraClient({ wallet: Wallet.fromSeed(seed), sessionBudgetRlusd: 0.1 });
const res = await dioptra.report("RLUSD", "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", { sizeUsd: 5000 });
console.log(res.data.reading.headline);
console.log("paid", res.amountRlusd, "RLUSD, tx", res.paymentTx);
