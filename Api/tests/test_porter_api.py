"""Porter Express through its documented customer API (account number + API
key). No database needed: the payload, the settings and Porter's replies."""

from __future__ import annotations

from decimal import Decimal
from types import SimpleNamespace

import pytest

from app import porter
from app.config import settings
from app.middleware.error import BusinessRuleError
from app.services import shipping_service

AREAS = [
    {"id": "area-salmiya", "name": "HAWALLY-SALMIYA"},
    {"id": "area-sabah-salem", "name": "MUBARAK AL KABIR-SABAH AL SALEM"},
]
PICKUP = {"name": "GR8", "contact": "GR8", "phone": "+96597275271", "address": "Mubarak Al Kabeer St.", "area_id": "area-sabah-salem"}


@pytest.fixture
def api(monkeypatch):
    monkeypatch.setattr(settings, "porter_account_no", "100578")
    monkeypatch.setattr(settings, "porter_api_key", "test-key")
    porter._cache.clear()


def _order_and_address():
    order = SimpleNamespace(order_number="GR8-1042", grand_total=Decimal("45.500"), email="buyer@gmail.com")
    address = SimpleNamespace(
        recipient_name="Abdullah", phone_e164="+96551234567", city="Salmiya", district="Block 10",
        line1="Salem Al Mubarak St, Building 24", line2="Second floor, flat 5",
    )
    return order, address


class TestWhichConnection:
    def test_the_api_key_wins_over_the_website_login(self, monkeypatch):
        monkeypatch.setattr(settings, "porter_base_url", "https://api.porterex.com")
        monkeypatch.setattr(settings, "porter_email", "ops@example.com")
        monkeypatch.setattr(settings, "porter_password", "secret")
        monkeypatch.setattr(settings, "porter_account_no", "")
        monkeypatch.setattr(settings, "porter_api_key", "")
        assert porter.mode() == "portal" and not porter.can_cancel()
        monkeypatch.setattr(settings, "porter_account_no", "100910")
        monkeypatch.setattr(settings, "porter_api_key", "key")
        assert porter.mode() == "api" and porter.can_cancel()

    def test_nothing_set_means_off(self, monkeypatch):
        for name in ("porter_account_no", "porter_api_key", "porter_base_url", "porter_email", "porter_password"):
            monkeypatch.setattr(settings, name, "")
        assert porter.mode() is None and not porter.is_enabled()


class TestPickupFromSettings:
    def test_the_area_name_is_resolved_to_porters_id(self, monkeypatch):
        for name, value in (("name", "GR8"), ("contact", "Ops"), ("phone", "9727 5271"), ("address", "Mubarak Al Kabeer St."),
                            ("area", "Mubarak Al Kabir - Sabah Al Salem")):
            monkeypatch.setattr(settings, f"porter_pickup_{name}", value)
        pickup = shipping_service.api_pickup(AREAS)
        assert pickup == {"name": "GR8", "contact": "Ops", "phone": "+96597275271", "address": "Mubarak Al Kabeer St.",
                          "area_id": "area-sabah-salem"}

    def test_an_unknown_area_or_a_missing_detail_means_not_set(self, monkeypatch):
        for name in ("name", "contact", "phone", "address"):
            monkeypatch.setattr(settings, f"porter_pickup_{name}", "x")
        monkeypatch.setattr(settings, "porter_pickup_area", "NOWHERE-ATALL")
        assert shipping_service.api_pickup(AREAS) is None
        monkeypatch.setattr(settings, "porter_pickup_area", "HAWALLY-SALMIYA")
        monkeypatch.setattr(settings, "porter_pickup_phone", "")
        assert shipping_service.api_pickup(AREAS) is None


class TestApiPayload:
    def test_a_paid_order_collects_nothing_and_names_both_ends(self):
        order, address = _order_and_address()
        body = shipping_service.build_api_payload(order, address, pickup=PICKUP, service_code="DE", area_id="area-salmiya",
                                                  weight=Decimal("1.5"), pieces=1, description="2 x Thobe")
        assert body["ProductCode"] == "DE" and body["Reference2"] == "GR8-1042"
        piece = body["Packages"][0]
        assert "Payment" not in piece and piece["GoodsCost"] == 45.5 and piece["ActualWeight"] == 1.5
        assert body["ShipmentShipper"]["Address"]["EncryptedAreaId"] == "area-sabah-salem"
        consignee = body["ShipmentConsignee"]
        assert consignee["Address"]["EncryptedAreaId"] == "area-salmiya" and consignee["Email"] == "buyer@gmail.com"
        assert consignee["Address"]["FullAddress"].startswith("Salmiya, Block 10")
        assert body["ShipmentDetail"]["Notes1"] == "Second floor, flat 5"

    def test_pieces_share_the_weight_to_the_gram(self):
        order, address = _order_and_address()
        body = shipping_service.build_api_payload(order, address, pickup=PICKUP, service_code="DS", area_id="a",
                                                  weight=Decimal("1"), pieces=3, description="Thobes")
        weights = [p["ActualWeight"] for p in body["Packages"]]
        assert weights == [0.334, 0.333, 0.333]
        assert "GoodsCost" not in body["Packages"][1]


class TestApiReplies:
    def test_areas_are_named_like_the_portal(self, api, monkeypatch):
        monkeypatch.setattr(porter, "_request", lambda *a, **k: [
            {"cityName": "HAWALLY", "areas": [{"areaEncryptedId": "s", "areaName": "SALMIYA"}, {"areaName": "no id"}]},
        ])
        assert porter.areas() == [{"id": "s", "name": "HAWALLY-SALMIYA"}]
        porter._cache.clear()

    def test_booking_reads_the_awb(self, api, monkeypatch):
        monkeypatch.setattr(porter, "_request", lambda *a, **k: {"message": "ok", "data": [{"awbNo": "PEXKW1"}]})
        assert porter.create_shipment({})["awbNo"] == "PEXKW1"

    def test_tracking_newest_first_is_read(self, api, monkeypatch):
        monkeypatch.setattr(porter, "_request", lambda *a, **k: {"shipmentStatuses": [
            {"shipmentStatusCode": "DELIVERED", "dateCreated": "2026-07-28 10:15:33+00"},
            {"shipmentStatusCode": "OFD", "dateCreated": "2026-07-28 07:02:11+00"},
        ]})
        assert shipping_service._latest_status_code(porter.tracking("A1")) == "DELIVERED"

    def test_the_label_must_be_an_https_link(self, api, monkeypatch):
        monkeypatch.setattr(porter, "_request", lambda *a, **k: {"url": "https://stage-api.porterex.com/x"})
        assert porter.label("A1") == {"url": "https://stage-api.porterex.com/x"}
        monkeypatch.setattr(porter, "_request", lambda *a, **k: {"url": "javascript:alert(1)"})
        with pytest.raises(porter.PorterError):
            porter.label("A1")

    def test_the_website_login_cannot_cancel(self, monkeypatch):
        monkeypatch.setattr(settings, "porter_account_no", "")
        with pytest.raises(porter.PorterError):
            porter.cancel("A1")


def test_out_for_delivery_cannot_be_cancelled(api, monkeypatch):
    shipment = SimpleNamespace(status="out_for_delivery", tracking_number="A1")
    monkeypatch.setattr(shipping_service, "latest_shipment", lambda db, order_id: shipment)
    with pytest.raises(BusinessRuleError):
        shipping_service.cancel_shipment(None, 1, actor_user_id=1)


class TestWebhook:
    """Porter pushes status changes to /shop/v1/shipping/porter/webhook."""

    @pytest.fixture
    def client(self, monkeypatch):
        from fastapi.testclient import TestClient

        from app.database import get_db
        from app.main import app

        calls: list = []
        monkeypatch.setattr(settings, "porter_webhook_key", "hook-key")
        monkeypatch.setattr(shipping_service, "handle_webhook", lambda db, payload: calls.append(payload) or True)
        app.dependency_overrides[get_db] = lambda: None
        try:
            yield TestClient(app), calls  # no lifespan: the half-hourly sync is not started
        finally:
            app.dependency_overrides.pop(get_db, None)

    def test_a_missing_or_wrong_key_is_refused(self, client):
        http, calls = client
        url = "/shop/v1/shipping/porter/webhook"
        assert http.post(url, json={"Shipmentno": "A1"}).status_code == 401
        assert http.post(url, json={"Shipmentno": "A1"}, headers={"x-api-key": "wrong"}).status_code == 401
        assert calls == []

    def test_the_right_key_is_accepted(self, client):
        http, calls = client
        r = http.post("/shop/v1/shipping/porter/webhook", headers={"x-api-key": "hook-key"},
                      json={"Shipmentno": "PEXKW1", "StatusCode": "OFD", "StatusDesc": "Out for delivery"})
        assert r.status_code == 200 and calls == [{"Shipmentno": "PEXKW1", "StatusCode": "OFD", "StatusDesc": "Out for delivery"}]

    def test_no_key_on_the_server_refuses_everything(self, client, monkeypatch):
        http, calls = client
        monkeypatch.setattr(settings, "porter_webhook_key", "")
        assert http.post("/shop/v1/shipping/porter/webhook", headers={"x-api-key": ""}, json={}).status_code == 401
        assert calls == []


class TestWebhookHandling:
    @staticmethod
    def _db(shipment):
        return SimpleNamespace(execute=lambda query: SimpleNamespace(scalar_one_or_none=lambda: shipment))

    def test_the_status_is_read_back_from_porter_not_the_call(self, monkeypatch):
        shipment = SimpleNamespace(status="created", tracking_number="PEXKW1")
        refreshed: list = []
        monkeypatch.setattr(shipping_service, "refresh_status", lambda db, s: refreshed.append(s))
        assert shipping_service.handle_webhook(self._db(shipment), {"Shipmentno": "PEXKW1", "StatusCode": "DELIVERED"})
        assert refreshed == [shipment] and shipment.status == "created"

    def test_unknown_settled_or_empty_calls_are_ignored(self, monkeypatch):
        monkeypatch.setattr(shipping_service, "refresh_status", lambda db, s: pytest.fail("must not refresh"))
        assert not shipping_service.handle_webhook(self._db(None), {"Shipmentno": "NOPE"})
        assert not shipping_service.handle_webhook(self._db(SimpleNamespace(status="delivered")), {"Shipmentno": "A1"})
        assert not shipping_service.handle_webhook(self._db(None), {})
        assert not shipping_service.handle_webhook(self._db(None), ["not", "a", "dict"])
