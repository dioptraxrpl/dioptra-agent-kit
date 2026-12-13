"""LangChain StructuredTools over the Dioptra client.

    from langchain_dioptra import get_dioptra_tools
    tools = get_dioptra_tools()                       # free daily sample, guard tool only
    tools = get_dioptra_tools(wallet=Wallet.from_seed(seed))   # paid tools too (pip install langchain-dioptra[pay])
"""
from __future__ import annotations

import json
from typing import Any, List, Optional

from dioptra_xrpl import DISCLAIMER, DioptraClient, DioptraError
from langchain_core.tools import BaseTool, BaseToolkit, StructuredTool
from pydantic import BaseModel, ConfigDict, Field

ISSUER_PATTERN = r"^r[1-9A-HJ-NP-Za-km-z]{24,34}$"


class TokenInput(BaseModel):
    currency: str = Field(description="Token currency: 3-character code (e.g. USD), 40-character hex code, or a symbol like RLUSD", min_length=3, max_length=40)
    issuer: str = Field(description="Issuer account, classic XRPL address starting with r", pattern=ISSUER_PATTERN)


class CheckInput(TokenInput):
    size_usd: Optional[float] = Field(default=None, ge=1, le=10_000_000, description="Planned trade size in USD, used for the exit-liquidity check")


class ExitInput(TokenInput):
    sizes_usd: Optional[List[float]] = Field(default=None, max_length=5, description="Up to 5 trade sizes in USD")
    direction: Optional[str] = Field(default=None, pattern="^(exit|entry)$")


class ChangesInput(BaseModel):
    issuer: str = Field(description="Issuer account, classic XRPL address starting with r", pattern=ISSUER_PATTERN)
    since_days: Optional[int] = Field(default=None, ge=1, le=36500)
    limit: Optional[int] = Field(default=None, ge=1, le=500)


class ReportInput(TokenInput):
    size_usd: Optional[float] = Field(default=None, ge=1, le=10_000_000)


def _dump(obj: Any) -> str:
    return json.dumps(obj, default=str, separators=(",", ":"))


def _safe(fn):
    def run(**kwargs):
        try:
            return fn(**kwargs)
        except DioptraError as e:
            return _dump({"error": {"code": e.code, "message": e.message, "charged": False}})
        except ValueError as e:
            return _dump({"error": {"code": "invalid_input", "message": str(e), "charged": False}})
    return run


def check_xrpl_token_tool(client: DioptraClient, **check_defaults: Any) -> StructuredTool:
    def check(currency: str, issuer: str, size_usd: Optional[float] = None) -> str:
        opts = dict(check_defaults)
        if size_usd is not None:
            opts["size_usd"] = size_usd
        return _dump(client.check_token_before_trade(currency, issuer, **opts).to_dict())

    return StructuredTool.from_function(
        func=_safe(check),
        name="check_xrpl_token_before_trade",
        description=(
            "Check an XRPL issued token with Dioptra BEFORE buying, swapping, or opening a trust line. Returns decision "
            "allow | warn | block, a 0-100 risk index and plain-English reasons (issuer clawback/freeze powers, exit liquidity, "
            "LP lock, name imitation, issuer history). Never trade a token that returns block. " + DISCLAIMER
        ),
        args_schema=CheckInput,
    )


def get_dioptra_tools(client: Optional[DioptraClient] = None, *, include_paid_tools: Optional[bool] = None,
                      check_defaults: Optional[dict] = None, **client_kwargs: Any) -> List[BaseTool]:
    """The guard tool, plus the paid detail tools when the client can pay (or include_paid_tools=True)."""
    client = client or DioptraClient(**client_kwargs)
    tools: List[BaseTool] = [check_xrpl_token_tool(client, **(check_defaults or {}))]
    if not (client.can_pay if include_paid_tools is None else include_paid_tools):
        return tools
    tools += [
        StructuredTool.from_function(
            func=_safe(lambda currency, issuer: _dump(client.flags(currency, issuer).data)),
            name="get_xrpl_token_flags",
            description="Dioptra issuer flags for an XRPL token: clawback, freeze, key control, authorization, transfer fee, domain, frozen trust lines, name-imitation check. Facts only. Costs $0.005 in RLUSD.",
            args_schema=TokenInput,
        ),
        StructuredTool.from_function(
            func=_safe(lambda currency, issuer, sizes_usd=None, direction=None: _dump(client.exit_capacity(currency, issuer, sizes_usd=sizes_usd, direction=direction).data)),
            name="get_xrpl_exit_capacity",
            description="Dioptra exit capacity: how much of an XRPL token converts to XRP within 1%, 2% and 5% price impact, AMM and order book routed together. Costs $0.01 in RLUSD.",
            args_schema=ExitInput,
        ),
        StructuredTool.from_function(
            func=_safe(lambda issuer, since_days=None, limit=None: _dump(client.issuer_changes(issuer, since_days=since_days, limit=limit).data)),
            name="get_xrpl_issuer_changes",
            description="Dioptra issuer rule-change history: every change to an XRPL issuer account's rules with tx hashes and a coverage note. Costs $0.01 in RLUSD.",
            args_schema=ChangesInput,
        ),
        StructuredTool.from_function(
            func=_safe(lambda currency, issuer, size_usd=None: _dump(client.report(currency, issuer, size_usd=size_usd).data)),
            name="get_xrpl_token_report",
            description="Dioptra full report on an XRPL token: 12 weighted checks, 0-100 risk index, every reason listed, signed reading. Costs $0.02 in RLUSD.",
            args_schema=ReportInput,
        ),
    ]
    return tools


class DioptraToolkit(BaseToolkit):
    """LangChain toolkit wrapper: DioptraToolkit(client=DioptraClient(wallet=...)).get_tools()."""

    model_config = ConfigDict(arbitrary_types_allowed=True)
    client: DioptraClient = Field(default_factory=DioptraClient)
    include_paid_tools: Optional[bool] = None
    check_defaults: dict = Field(default_factory=dict)

    def get_tools(self) -> List[BaseTool]:
        return get_dioptra_tools(self.client, include_paid_tools=self.include_paid_tools, check_defaults=self.check_defaults)
