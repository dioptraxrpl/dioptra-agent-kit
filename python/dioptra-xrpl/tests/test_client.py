import pytest
import requests

from dioptra_xrpl import DioptraBudgetError, DioptraClient, DioptraError, DioptraPaymentRequiredError, normalize_currency
from fake_server import ISSUER, PAY_TO, RLUSD_HEX, FakeDioptra, mount, report, req402

pytest.importorskip("x402_xrpl")


def free_client(adapter, **kw):
    return DioptraClient(session=mount(requests.Session(), adapter), **kw)


def paid_client(adapter, **kw):
    """Real x402-xrpl session with a mocked signer and a mocked transport: no network, no payment."""
    c = DioptraClient(session=mount(requests.Session(), adapter), payment_header_factory=lambda *a, **k: "MOCK_SIGNED_PAYMENT", **kw)
    mount(c.paid_session(), adapter)
    return c


def test_sample_blocks_high_risk():
    a = FakeDioptra(report(72, "high"))
    r = free_client(a).check_token_before_trade("RLUSD", ISSUER)
    assert "/v1/sample?currency=" + RLUSD_HEX in a.calls[0]["url"]
    assert r.decision == "block" and r.source == "sample" and r.risk_index == 72
    assert r.reasons[0].startswith("high concern")
    assert r.disclaimer == "Risk data, not financial advice."
    assert r.to_dict()["top_checks"][0]["check_id"] == "clawback"


def test_sample_used_up_warns_and_block_option():
    a = FakeDioptra(report(10, "low"), sample_status=429)
    r = free_client(a).check_token_before_trade("USD", ISSUER)
    assert r.decision == "warn" and r.source == "unavailable" and "used up" in r.reasons[0]
    assert free_client(a).check_token_before_trade("USD", ISSUER, on_unavailable="block").decision == "block"


def test_caller_wallet_header():
    a = FakeDioptra(report(10, "low"))
    free_client(a, caller_wallet=ISSUER).sample("USD", ISSUER)
    assert a.calls[0]["headers"]["X-Caller-Wallet"] == ISSUER


def test_paid_endpoint_without_wallet_raises_with_402():
    a = FakeDioptra(report(10, "low"))
    with pytest.raises(DioptraPaymentRequiredError) as e:
        free_client(a).flags("USD", ISSUER)
    assert e.value.payment_required["accepts"][0]["payTo"] == PAY_TO


def test_paid_flow_pays_and_allows():
    a = FakeDioptra(report(12, "low", drivers=[]))
    c = paid_client(a)
    r = c.check_token_before_trade("RLUSD", ISSUER, size_usd=5000)
    assert [x["paid"] for x in a.calls] == [False, True]
    assert a.calls[1]["headers"]["PAYMENT-SIGNATURE"] == "MOCK_SIGNED_PAYMENT"
    assert "size_usd=5000" in a.calls[0]["url"]
    assert r.decision == "allow" and r.source == "paid" and r.payment_tx == "F" * 64
    assert c.spent == 0.02


@pytest.mark.parametrize("risk,band,expected", [(45, "elevated", "warn"), (60, "high", "block"), (10, "insufficient_data", "warn")])
def test_bands(risk, band, expected):
    assert paid_client(FakeDioptra(report(risk, band, drivers=[]))).check_token_before_trade("USD", ISSUER).decision == expected


@pytest.mark.parametrize("over", [{"payTo": "rEvi1ueyHVt9HnPRbcXWnmyBHBeBfsBGr5"}, {"asset": "XRP"}, {"network": "xrpl:1"}, {"amount": "5"},
                                  {"extra": {"issuer": "rEvi1ueyHVt9HnPRbcXWnmyBHBeBfsBGr5"}}])
def test_refuses_bad_terms(over):
    a = FakeDioptra(report(10, "low"), offer=req402(**over))
    with pytest.raises(DioptraPaymentRequiredError) as e:
        paid_client(a).flags("USD", ISSUER)
    assert "refused" in e.value.message
    assert not any(x["paid"] for x in a.calls)


def test_budget_and_cap():
    a = FakeDioptra(report(10, "low"))
    c = paid_client(a, session_budget_rlusd=0.03)
    c.report("USD", ISSUER)
    with pytest.raises(DioptraBudgetError):
        c.report("USD", ISSUER)
    with pytest.raises(DioptraBudgetError):
        paid_client(a, max_payment_rlusd=0.01).report("USD", ISSUER)


def test_params_pass_through():
    a = FakeDioptra({"capacity": []})
    c = paid_client(a)
    c.exit_capacity("USD", ISSUER, sizes_usd=[1000, 100000], direction="entry")
    c.issuer_changes(ISSUER, limit=50, since_days=90)
    assert "sizes_usd=1000%2C100000" in a.calls[0]["url"] and "direction=entry" in a.calls[0]["url"]
    assert a.calls[2]["url"].endswith("/v1/issuer/changes?issuer=" + ISSUER + "&limit=50&since_days=90")


def test_api_error():
    class Err(FakeDioptra):
        def send(self, request, **kw):
            return self._resp(request, 400, {"error": {"code": "invalid_issuer", "message": "bad", "charged": False}})
    with pytest.raises(DioptraError) as e:
        free_client(Err({})).sample("USD", ISSUER)
    assert e.value.code == "invalid_issuer"


def test_input_validation():
    assert normalize_currency("$RLUSD") == RLUSD_HEX
    assert normalize_currency("USD") == "USD"
    with pytest.raises(ValueError):
        normalize_currency("XRP")
    with pytest.raises(ValueError):
        DioptraClient().check_token_before_trade("USD", "not-an-address")
