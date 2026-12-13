"""python examples/check_token.py RLUSD rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De"""
import sys

from dioptra_xrpl import DioptraClient

currency, issuer = (sys.argv[1:3] + ["RLUSD", "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De"][len(sys.argv[1:3]):])[:2]
check = DioptraClient().check_token_before_trade(currency, issuer)
print(check.decision.upper(), check.risk_index, check.band)
for r in check.reasons:
    print(" -", r)
print(check.disclaimer)
