"""Dioptra client: wraps the endpoints, pays 402s with x402-xrpl using the caller's own wallet, and falls back to
the free daily sample when no wallet is configured. Risk data, not financial advice."""
from __future__ import annotations

import base64
import json
import re
from dataclasses import asdict, dataclass, field
from typing import Any, Callable, Literal, Mapping, Optional

import requests

DEFAULT_BASE_URL = "https://api.dioptraxrpl.com"
DISCLAIMER = "Risk data, not financial advice."
RLUSD_HEX = "524C555344000000000000000000000000000000"
RLUSD_ISSUER = {"xrpl:0": "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De", "xrpl:1": "rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG"}
DIOPTRA_PAY_TO_MAINNET = "rJaKCVGA9YKVbQADKfVSFLQANyQkZeBzjb"
PRICES_RLUSD = {"/v1/token/flags": 0.005, "/v1/token/exit-capacity": 0.01, "/v1/issuer/changes": 0.01, "/v1/token/report": 0.02}
DEFAULT_RPC = {"xrpl:0": "https://s1.ripple.com:51234/", "xrpl:1": "https://s.altnet.rippletest.net:51234/"}
DEFAULT_MAX_RISK_INDEX = 59
DEFAULT_WARN_AT_RISK_INDEX = 40

_ADDRESS = re.compile(r"^r[1-9A-HJ-NP-Za-km-z]{24,34}$")
_HEX40 = re.compile(r"^[0-9A-Fa-f]{40}$")
_CODE3 = re.compile(r"^[A-Za-z0-9?!@#$%^&*<>(){}\[\]|]{3}$")

Decision = Literal["allow", "warn", "block"]
_RANK = {"allow": 0, "warn": 1, "block": 2}


class DioptraError(Exception):
    """An error answered by the API. Dioptra never charges for these."""

    def __init__(self, status: int, code: str, message: str, retry_after: Optional[int] = None):
        super().__init__(message)
        self.status, self.code, self.message, self.retry_after = status, code, message, retry_after


class DioptraPaymentRequiredError(DioptraError):
    """Payment needed and not made (no wallet, or the offered terms were refused). payment_required holds the 402 body."""

    def __init__(self, message: str, payment_required: Optional[dict] = None):
        super().__init__(402, "payment_required", message)
        self.payment_required = payment_required


class DioptraBudgetError(DioptraError):
    def __init__(self, message: str):
        super().__init__(402, "budget_exceeded", message)


@dataclass
class DioptraResult:
    data: dict
    source: Literal["paid", "sample", "free"]
    payment_tx: Optional[str] = None
    payer: Optional[str] = None
    amount_rlusd: Optional[str] = None


@dataclass
class TradeCheck:
    decision: Decision
    reasons: list[str]
    risk_index: Optional[float]
    band: Optional[str]
    source: Literal["paid", "sample", "unavailable"]
    confidence: Optional[str] = None
    headline: Optional[str] = None
    reading_id: Optional[str] = None
    ledger_index: Optional[int] = None
    payment_tx: Optional[str] = None
    report: Optional[dict] = field(default=None, repr=False)
    disclaimer: str = DISCLAIMER

    def to_dict(self, include_report: bool = False) -> dict:
        d = asdict(self)
        if not include_report:
            rep = d.pop("report") or {}
            d["top_checks"] = (rep.get("drivers") or [])[:5]
        return d


def normalize_currency(value: str) -> str:
    """3-character code, 40-hex code, or a 4-20 character symbol (hex-encoded, e.g. RLUSD)."""
    c = value.strip().lstrip("$")
    if c.upper() == "XRP":
        raise ValueError("XRP itself has no issuer; Dioptra checks issued tokens.")
    if _HEX40.match(c):
        return c.upper()
    if _CODE3.match(c):
        return c
    if 4 <= len(c) <= 20 and all(32 <= ord(ch) < 127 for ch in c):
        return c.encode("ascii").hex().upper().ljust(40, "0")
    raise ValueError("currency must be a 3-character code, a 40-character hex code, or a 4-20 character symbol.")


def _issuer(value: str) -> str:
    v = value.strip()
    if not _ADDRESS.match(v):
        raise ValueError("issuer must be a classic XRPL address (starts with r).")
    return v


def _decode_b64_json(v: Optional[str]) -> dict:
    if not v:
        return {}
    try:
        return json.loads(base64.b64decode(v).decode("utf-8"))
    except Exception:
        return {}


class DioptraClient:
    """
    DioptraClient()                                  # free endpoints + free daily sample
    DioptraClient(wallet=Wallet.from_seed(seed))     # paid calls in RLUSD via x402-xrpl (pip install dioptra-xrpl[pay])
    """

    def __init__(
        self,
        *,
        base_url: str = DEFAULT_BASE_URL,
        wallet: Any = None,
        network: Literal["xrpl:0", "xrpl:1"] = "xrpl:0",
        rpc_url: Optional[str] = None,
        max_payment_rlusd: float = 0.02,
        session_budget_rlusd: Optional[float] = None,
        allowed_pay_to: Optional[list[str]] = None,
        payment_header_factory: Optional[Callable[..., str]] = None,
        paid_session: Optional[requests.Session] = None,
        session: Optional[requests.Session] = None,
        caller_wallet: Optional[str] = None,
        timeout: float = 60.0,
    ):
        if network not in ("xrpl:0", "xrpl:1"):
            raise ValueError("network must be xrpl:0 or xrpl:1")
        if caller_wallet is not None:
            _issuer(caller_wallet)
        self.base_url = base_url.rstrip("/")
        self.network = network
        self.wallet = wallet
        self.rpc_url = rpc_url or DEFAULT_RPC[network]
        self.max_payment_rlusd = max_payment_rlusd
        self.session_budget_rlusd = session_budget_rlusd
        if allowed_pay_to is None and self.base_url == DEFAULT_BASE_URL and network == "xrpl:0":
            allowed_pay_to = [DIOPTRA_PAY_TO_MAINNET]
        self.allowed_pay_to = allowed_pay_to
        self.payment_header_factory = payment_header_factory
        self._paid = paid_session
        self.session = session or requests.Session()
        self.caller_wallet = caller_wallet
        self.timeout = timeout
        self._spent = 0.0

    # ---- state ----
    @property
    def can_pay(self) -> bool:
        return bool(self._paid is not None or self.wallet is not None or self.payment_header_factory is not None)

    @property
    def spent(self) -> float:
        return round(self._spent, 6)

    # ---- free ----
    def discovery(self) -> DioptraResult:
        return self._free("/.well-known/x402")

    def methodology(self) -> DioptraResult:
        return self._free("/v1/methodology")

    def keys(self) -> DioptraResult:
        return self._free("/v1/keys")

    def track_record(self) -> DioptraResult:
        return self._free("/v1/track-record")

    def sample(self, currency: str, issuer: str) -> DioptraResult:
        """One free full report per caller per UTC day; a second call raises DioptraError(429, 'free_sample_used')."""
        headers = {"X-Caller-Wallet": self.caller_wallet} if self.caller_wallet else {}
        r = self._free("/v1/sample", {"currency": normalize_currency(currency), "issuer": _issuer(issuer)}, headers)
        r.source = "sample"
        return r

    # ---- paid ----
    def flags(self, currency: str, issuer: str) -> DioptraResult:
        return self._paid_get("/v1/token/flags", {"currency": normalize_currency(currency), "issuer": _issuer(issuer)})

    def exit_capacity(self, currency: str, issuer: str, *, sizes_usd: Optional[list[float]] = None, direction: Optional[str] = None) -> DioptraResult:
        q = {"currency": normalize_currency(currency), "issuer": _issuer(issuer)}
        if sizes_usd:
            q["sizes_usd"] = ",".join(str(s) for s in sizes_usd)
        if direction:
            q["direction"] = direction
        return self._paid_get("/v1/token/exit-capacity", q)

    def issuer_changes(self, issuer: str, *, limit: Optional[int] = None, since_days: Optional[int] = None) -> DioptraResult:
        q = {"issuer": _issuer(issuer)}
        if limit is not None:
            q["limit"] = str(limit)
        if since_days is not None:
            q["since_days"] = str(since_days)
        return self._paid_get("/v1/issuer/changes", q)

    def report(self, currency: str, issuer: str, *, size_usd: Optional[float] = None, include: Optional[list[str]] = None) -> DioptraResult:
        q = {"currency": normalize_currency(currency), "issuer": _issuer(issuer)}
        if size_usd is not None:
            q["size_usd"] = str(size_usd)
        if include:
            q["include"] = ",".join(include)
        return self._paid_get("/v1/token/report", q)

    def report_or_sample(self, currency: str, issuer: str, *, size_usd: Optional[float] = None) -> DioptraResult:
        return self.report(currency, issuer, size_usd=size_usd) if self.can_pay else self.sample(currency, issuer)

    # ---- guard ----
    def check_token_before_trade(
        self,
        currency: str,
        issuer: str,
        *,
        max_risk_index: float = DEFAULT_MAX_RISK_INDEX,
        warn_at_risk_index: Optional[float] = None,
        size_usd: Optional[float] = None,
        on_unavailable: Decision = "warn",
        on_insufficient_data: Decision = "warn",
        use_free_sample: bool = True,
    ) -> TradeCheck:
        """allow / warn / block with reasons. API and payment problems become on_unavailable; bad input raises ValueError."""
        cur, iss = normalize_currency(currency), _issuer(issuer)
        warn_at = warn_at_risk_index if warn_at_risk_index is not None else min(DEFAULT_WARN_AT_RISK_INDEX, max_risk_index)

        def unavailable(reason: str) -> TradeCheck:
            return TradeCheck(decision=on_unavailable, reasons=["No Dioptra reading was available: " + reason], risk_index=None, band=None, source="unavailable")

        try:
            if self.can_pay:
                res = self.report(cur, iss, size_usd=size_usd)
            elif use_free_sample:
                res = self.sample(cur, iss)
            else:
                return unavailable("no wallet is configured for paid reports and the free sample is turned off.")
        except DioptraError as e:
            if e.code == "free_sample_used":
                return unavailable("today's free sample is used up. Configure a wallet to pay $0.02 per report.")
            return unavailable(e.message)
        except Exception as e:  # network errors etc.
            return unavailable(str(e))

        rep = res.data
        rd = rep.get("reading") or {}
        reasons: list[str] = []
        decision: Decision = "allow"
        worst = lambda a, b: a if _RANK[a] >= _RANK[b] else b  # noqa: E731
        ri, band = rd.get("risk_index"), rd.get("band")
        if band == "insufficient_data":
            decision = worst(decision, on_insufficient_data)
            reasons.append("Not enough of the 12 checks could be evaluated to give a reliable risk index.")
        if isinstance(ri, (int, float)):
            if ri > max_risk_index:
                decision = "block"
                reasons.append(f"Risk index {ri} ({band}) is above the limit of {max_risk_index}.")
            elif ri >= warn_at:
                decision = worst(decision, "warn")
                reasons.append(f"Risk index {ri} ({band}) is at or above the warning level of {warn_at}.")
        for f in rd.get("floors_applied") or []:
            if isinstance(f, dict) and f.get("reason"):
                reasons.append(str(f["reason"]))
        for d in rep.get("drivers") or []:
            if isinstance(d, dict) and d.get("finding"):
                reasons.append(d["finding"])
        if rd.get("headline"):
            reasons.insert(0, rd["headline"])
        proof = rep.get("proof") or {}
        return TradeCheck(
            decision=decision, reasons=list(dict.fromkeys(reasons)), risk_index=ri, band=band,
            source="paid" if res.source == "paid" else "sample", confidence=rd.get("confidence"), headline=rd.get("headline"),
            reading_id=proof.get("reading_id"), ledger_index=proof.get("ledger_index"), payment_tx=res.payment_tx, report=rep,
        )

    # ---- internals ----
    def _acceptable(self, a: Mapping[str, Any]) -> bool:
        try:
            amt = float(a.get("amount"))
        except (TypeError, ValueError):
            return False
        extra = a.get("extra") or {}
        return (
            a.get("scheme") == "exact"
            and a.get("network") == self.network
            and str(a.get("asset", "")).upper() == RLUSD_HEX
            and extra.get("issuer") == RLUSD_ISSUER[self.network]
            and 0 < amt <= self.max_payment_rlusd + 1e-12
            and (self.allowed_pay_to is None or a.get("payTo") in self.allowed_pay_to)
        )

    def _selector(self, accepts, network_filter=None, scheme_filter=None, max_value=None):
        for a in accepts:
            d = a if isinstance(a, Mapping) else getattr(a, "__dict__", {})
            if self._acceptable(d):
                return a
        raise ValueError("no_acceptable_payment_requirement")

    def paid_session(self) -> requests.Session:
        if self._paid is None:
            try:
                from x402_xrpl.clients import x402_requests
            except ImportError as e:  # pragma: no cover
                raise RuntimeError("Paid calls need x402-xrpl: pip install 'dioptra-xrpl[pay]'") from e
            self._paid = x402_requests(
                self.wallet, rpc_url=self.rpc_url, network_filter=self.network, scheme_filter="exact",
                payment_requirements_selector=self._selector, payment_header_factory=self.payment_header_factory,
            )
        return self._paid

    def _url(self, path: str) -> str:
        return self.base_url + path

    def _free(self, path: str, params: Optional[dict] = None, headers: Optional[dict] = None) -> DioptraResult:
        r = self.session.get(self._url(path), params=params, headers={"Accept": "application/json", **(headers or {})}, timeout=self.timeout)
        return DioptraResult(data=self._body(r), source="free")

    def _paid_get(self, path: str, params: dict) -> DioptraResult:
        price = PRICES_RLUSD.get(path, 0.0)
        if not self.can_pay:
            r = self.session.get(self._url(path), params=params, headers={"Accept": "application/json"}, timeout=self.timeout)
            if r.status_code == 402:
                raise DioptraPaymentRequiredError(f"{path} is a paid endpoint ({price} RLUSD). Configure a wallet, or pay the attached x402 requirements yourself.", _json_or_none(r))
            return DioptraResult(data=self._body(r), source="free")
        if price > self.max_payment_rlusd + 1e-12:
            raise DioptraBudgetError(f"{path} costs {price} RLUSD, above max_payment_rlusd {self.max_payment_rlusd}.")
        if self.session_budget_rlusd is not None and self._spent + price > self.session_budget_rlusd + 1e-12:
            raise DioptraBudgetError(f"Session budget of {self.session_budget_rlusd} RLUSD would be exceeded (spent {self.spent}).")
        r = self.paid_session().get(self._url(path), params=params, headers={"Accept": "application/json"}, timeout=self.timeout)
        if r.status_code == 402:
            body = _json_or_none(r) or {}
            accepts = body.get("accepts") or []
            if any(self._acceptable(a) for a in accepts if isinstance(a, Mapping)):
                why = body.get("error") or "the payment was not accepted"
            else:
                o = accepts[0] if accepts else {}
                why = f"the offered terms were refused ({o.get('amount')} of {o.get('asset')} on {o.get('network')} to {o.get('payTo')})"
            raise DioptraPaymentRequiredError(f"Payment not completed: {why}.", body)
        data = self._body(r)
        settle = _decode_b64_json(r.headers.get("PAYMENT-RESPONSE"))
        self._spent += price
        return DioptraResult(data=data, source="paid", payment_tx=settle.get("transaction"), payer=settle.get("payer"), amount_rlusd=str(price))

    @staticmethod
    def _body(r: requests.Response) -> dict:
        try:
            body = r.json() if r.content else {}
        except ValueError:
            raise DioptraError(r.status_code, "bad_response", f"Dioptra returned a non-JSON response (HTTP {r.status_code}).")
        if not r.ok:
            e = (body or {}).get("error") or {}
            ra = r.headers.get("Retry-After")
            raise DioptraError(r.status_code, e.get("code", f"http_{r.status_code}"), e.get("message", f"HTTP {r.status_code}"), int(ra) if ra and ra.isdigit() else None)
        return body


def _json_or_none(r: requests.Response) -> Optional[dict]:
    try:
        return r.json()
    except ValueError:
        return None
