# langchain-dioptra

[LangChain](https://python.langchain.com) and [LangGraph](https://langchain-ai.github.io/langgraph/) tools for [Dioptra](https://dioptraxrpl.com): let your agent check any XRPL token before it trades.

```
pip install langchain-dioptra            # guard tool on the free daily sample
pip install 'langchain-dioptra[pay]'     # paid tools via x402-xrpl
```

```python
from langchain_dioptra import get_dioptra_tools
from langgraph.prebuilt import create_react_agent

agent = create_react_agent("openai:gpt-4.1-mini", tools=get_dioptra_tools(),
                           prompt="Before any XRPL trade, call check_xrpl_token_before_trade. Refuse if it returns block.")
agent.invoke({"messages": [("user", "Is RLUSD from rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De safe to buy?")]})
```

## Tools

| Tool | When included | Price |
|---|---|---|
| `check_xrpl_token_before_trade` | always | 0.02 RLUSD, or the free daily sample without a wallet |
| `get_xrpl_token_report` | wallet or signer configured | 0.02 |
| `get_xrpl_token_flags` | wallet or signer configured | 0.005 |
| `get_xrpl_exit_capacity` | wallet or signer configured | 0.01 |
| `get_xrpl_issuer_changes` | wallet or signer configured | 0.01 |

```python
import os
from xrpl.wallet import Wallet
from dioptra_xrpl import DioptraClient
from langchain_dioptra import DioptraToolkit

tools = DioptraToolkit(client=DioptraClient(wallet=Wallet.from_seed(os.environ["DIOPTRA_WALLET_SEED"]), session_budget_rlusd=1),
                       check_defaults={"max_risk_index": 50}).get_tools()
```

Tools return JSON strings. API and payment errors come back as `{"error": {...}}` output instead of exceptions, so the agent can read them.

## Payment safety

The kit pays only with the wallet **you** pass in, and only when every one of these holds:
- scheme `exact` on the network you configured (`xrpl:0` mainnet by default, or `xrpl:1` testnet);
- asset is RLUSD from the official issuer for that network;
- amount is at or below `max_payment_rlusd` (default 0.02);
- payee is Dioptra's published payout address (`rJaKCVGA9YKVbQADKfVSFLQANyQkZeBzjb`) when you use the default API URL (override with `allowed_pay_to`);
- the optional `session_budget_rlusd` has room.

Anything else is refused before signing and surfaces as a payment-required error. Use a dedicated wallet holding only a few RLUSD. Never commit its seed; load it from an environment variable or a secrets manager.

Example: [`examples/langgraph_agent.py`](examples/langgraph_agent.py).

**Risk data, not financial advice.** Dioptra reports facts read from the public XRP Ledger and a scored opinion of risk. It does not tell you to buy or sell anything. Not affiliated with Ripple or the XRPL Foundation.

MIT License.
