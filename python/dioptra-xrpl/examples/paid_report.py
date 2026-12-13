"""DIOPTRA_WALLET_SEED=... python examples/paid_report.py
Uses a dedicated wallet holding a little RLUSD; each report costs 0.02 RLUSD. Never commit the seed."""
import os

from xrpl.wallet import Wallet

from dioptra_xrpl import DioptraClient

client = DioptraClient(wallet=Wallet.from_seed(os.environ["DIOPTRA_WALLET_SEED"]), session_budget_rlusd=0.1)
res = client.report("RLUSD", "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", size_usd=5000)
print(res.data["reading"]["headline"])
print("paid", res.amount_rlusd, "RLUSD, tx", res.payment_tx)
