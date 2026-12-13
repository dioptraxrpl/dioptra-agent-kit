# dioptra-xrpl

Python client for [Dioptra](https://dioptraxrpl.com), the pay-per-call XRPL token and issuer risk API for AI agents. It wraps every endpoint, answers `402 Payment Required` by paying in RLUSD with [`x402-xrpl`](https://pypi.org/project/x402-xrpl/) using **your** wallet, falls back to the free daily sample when no wallet is set, and gives you `check_token_before_trade`.

```
pip install dioptra-xrpl          # free sample + free endpoints
pip install 'dioptra-xrpl[pay]'   # adds x402-xrpl for paid calls
```

```python
from dioptra_xrpl import DioptraClient

check = DioptraClient().check_token_before_trade("RLUSD", "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De")
print(check.decision, check.risk_index, check.band)
print("\n".join(check.reasons))
```

Paid calls:

```python
import os
from xrpl.wallet import Wallet
from dioptra_xrpl import DioptraClient

client = DioptraClient(wallet=Wallet.from_seed(os.environ["DIOPTRA_WALLET_SEED"]), session_budget_rlusd=1)
res = client.report("RLUSD", "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", size_usd=5000)
print(res.data["reading"]["headline"], res.payment_tx)
```

Methods: `check_token_before_trade`, `report`, `flags`, `exit_capacity`, `issuer_changes`, `sample`, `report_or_sample`, `discovery`, `methodology`, `keys`, `track_record`. Options for the guard: `max_risk_index` (59), `warn_at_risk_index` (40), `size_usd`, `on_unavailable` ("warn"), `on_insufficient_data` ("warn"), `use_free_sample` (True).

## Prices

| Call | Endpoint | Price (RLUSD, 1 RLUSD = $1) |
|---|---|---|
| Issuer flags | `/v1/token/flags` | 0.005 |
| Exit capacity | `/v1/token/exit-capacity` | 0.01 |
| Issuer rule changes | `/v1/issuer/changes` | 0.01 |
| Full report (0-100 risk index, 12 checks) | `/v1/token/report` | 0.02 |
| Free sample (full report) | `/v1/sample` | free, 1 per caller per UTC day |

## Payment safety

The kit pays only with the wallet **you** pass in, and only when every one of these holds:
- scheme `exact` on the network you configured (`xrpl:0` mainnet by default, or `xrpl:1` testnet);
- asset is RLUSD from the official issuer for that network;
- amount is at or below `max_payment_rlusd` (default 0.02);
- payee is Dioptra's published payout address (`rJaKCVGA9YKVbQADKfVSFLQANyQkZeBzjb`) when you use the default API URL (override with `allowed_pay_to`);
- the optional `session_budget_rlusd` has room.

Anything else is refused before signing and surfaces as a payment-required error. Use a dedicated wallet holding only a few RLUSD. Never commit its seed; load it from an environment variable or a secrets manager.

Examples: [`examples/check_token.py`](examples/check_token.py), [`examples/paid_report.py`](examples/paid_report.py).

**Risk data, not financial advice.** Dioptra reports facts read from the public XRP Ledger and a scored opinion of risk. It does not tell you to buy or sell anything. Not affiliated with Ripple or the XRPL Foundation.

MIT License.
