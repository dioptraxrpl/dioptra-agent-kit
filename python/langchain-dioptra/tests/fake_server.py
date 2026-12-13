import base64
import json

import requests
from requests.adapters import BaseAdapter

RLUSD_HEX = "524C555344000000000000000000000000000000"
ISSUER = "rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De"
PAY_TO = "rJaKCVGA9YKVbQADKfVSFLQANyQkZeBzjb"


def report(risk, band, drivers=None):
    return {
        "asset": {"currency": RLUSD_HEX, "issuer": ISSUER},
        "reading": {"risk_index": risk, "band": band, "confidence": "high", "headline": f"{band} concern ({risk} of 100).", "floors_applied": []},
        "drivers": drivers if drivers is not None else [{"check_id": "clawback", "points": 8.0, "finding": "The issuer has enabled clawback."}],
        "proof": {"reading_id": "r-1", "ledger_index": 100},
    }


def req402(amount="0.02", **over):
    a = {"scheme": "exact", "network": "xrpl:0", "amount": amount, "asset": RLUSD_HEX, "payTo": PAY_TO, "maxTimeoutSeconds": 600,
         "extra": {"issuer": ISSUER, "invoiceId": "ABC", "sourceTag": 20260601}}
    a.update(over)
    return {"x402Version": 2, "resource": {"url": "https://api.dioptraxrpl.com/v1/token/report"}, "accepts": [a], "error": "PAYMENT-SIGNATURE header is required"}


class FakeDioptra(BaseAdapter):
    """402 without PAYMENT-SIGNATURE, 200 with it; /v1/sample always 200 (or a fixed status)."""

    def __init__(self, body, *, offer=None, sample_status=200):
        super().__init__()
        self.body, self.offer, self.sample_status = body, offer or req402(), sample_status
        self.calls = []

    def _resp(self, req, status, body, headers=None):
        r = requests.Response()
        r.status_code, r.url, r.request = status, req.url, req
        r._content = json.dumps(body).encode()
        r.headers.update({"content-type": "application/json", **(headers or {})})
        r.encoding = "utf-8"
        return r

    def send(self, request, **kw):
        paid = "PAYMENT-SIGNATURE" in request.headers
        self.calls.append({"url": request.url, "paid": paid, "headers": dict(request.headers)})
        if "/v1/sample" in request.url:
            if self.sample_status != 200:
                return self._resp(request, self.sample_status, {"error": {"code": "free_sample_used", "message": "used", "charged": False}}, {"Retry-After": "60"})
            return self._resp(request, 200, self.body)
        if not paid:
            return self._resp(request, 402, self.offer)
        settle = base64.b64encode(json.dumps({"success": True, "transaction": "F" * 64, "payer": "rPayer"}).encode()).decode()
        return self._resp(request, 200, self.body, {"PAYMENT-RESPONSE": settle})

    def close(self):
        pass


def mount(session, adapter):
    session.mount("https://", adapter)
    session.mount("http://", adapter)
    return session
