import json

import requests

from dioptra_xrpl import DioptraClient
from fake_server import ISSUER, FakeDioptra, mount, report
from langchain_dioptra import DioptraToolkit, get_dioptra_tools


def test_guard_only_without_wallet_uses_sample():
    a = FakeDioptra(report(85, "severe"))
    tools = get_dioptra_tools(DioptraClient(session=mount(requests.Session(), a)))
    assert [t.name for t in tools] == ["check_xrpl_token_before_trade"]
    out = json.loads(tools[0].invoke({"currency": "RLUSD", "issuer": ISSUER}))
    assert "/v1/sample" in a.calls[0]["url"]
    assert out["decision"] == "block" and out["risk_index"] == 85
    assert "report" not in out and out["top_checks"][0]["check_id"] == "clawback"
    assert out["disclaimer"] == "Risk data, not financial advice."


def test_schema_rejects_bad_issuer():
    tool = get_dioptra_tools(DioptraClient())[0]
    try:
        tool.invoke({"currency": "USD", "issuer": "nope"})
        raised = False
    except Exception:
        raised = True
    assert raised


def test_paid_tools_with_mocked_signer():
    a = FakeDioptra({"asset": {"currency": "USD", "issuer": ISSUER}, "findings": []})
    c = DioptraClient(session=mount(requests.Session(), a), payment_header_factory=lambda *x, **k: "SIGNED")
    mount(c.paid_session(), a)
    tools = DioptraToolkit(client=c).get_tools()
    names = sorted(t.name for t in tools)
    assert names == ["check_xrpl_token_before_trade", "get_xrpl_exit_capacity", "get_xrpl_issuer_changes", "get_xrpl_token_flags", "get_xrpl_token_report"]
    flags = next(t for t in tools if t.name == "get_xrpl_token_flags")
    out = json.loads(flags.invoke({"currency": "USD", "issuer": ISSUER}))
    assert out["findings"] == [] and [x["paid"] for x in a.calls] == [False, True]


def test_errors_become_tool_output_not_exceptions():
    a = FakeDioptra(report(10, "low"))
    tools = get_dioptra_tools(DioptraClient(session=mount(requests.Session(), a)), include_paid_tools=True)
    flags = next(t for t in tools if t.name == "get_xrpl_token_flags")
    out = json.loads(flags.invoke({"currency": "USD", "issuer": ISSUER}))
    assert out["error"]["code"] == "payment_required" and out["error"]["charged"] is False


def test_check_defaults():
    a = FakeDioptra(report(30, "moderate"))
    tools = get_dioptra_tools(DioptraClient(session=mount(requests.Session(), a)), check_defaults={"max_risk_index": 20})
    assert json.loads(tools[0].invoke({"currency": "USD", "issuer": ISSUER}))["decision"] == "block"
