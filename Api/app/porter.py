"""Porter Express, the delivery company, and nothing else: one file to change
if the courier or its API ever does, as hesabe.py is for payment.

Two ways in, chosen by what is configured:

``api``     Porter's documented customer API (stage.porterex.com/pages/apidetails):
            the account number and an API key from My Portal -> API settings
            buy a 20-minute token. Book, track, label (PDF) and cancel.
            Preferred: it is the interface Porter supports and keeps stable.
            The pickup address is GR8's own, from the PORTER_PICKUP_* settings.
``portal``  The Porter website login (email and password), calling the same
            endpoints the portal calls. Used only while no API key is set; the
            pickup address is the Porter account's default one.

When both are set, the API wins. A reply that does not look as expected raises
PorterError rather than being guessed at. One token is kept in memory,
refreshed shortly before it expires, and re-issued once if Porter rejects it
early. Lists that change rarely are cached. Nothing here touches the database.
"""

from __future__ import annotations

import base64
import json
import logging
import threading
import time
from typing import Any

import httpx

from app.config import settings

log = logging.getLogger(__name__)

_TIMEOUT_SECONDS = 30
_lock = threading.Lock()
_token: dict[str, Any] = {"value": None, "expires": 0.0, "claims": {}, "mode": None}
_cache: dict[str, tuple[float, Any]] = {}

#: Porter's Kuwait services by code. Through the API the code is sent as is.
API_SERVICES = {"DS": "DOMESTIC STANDARD", "DE": "DOMESTIC EXPRESS", "DF": "DOMESTIC FASTTRACK"}


class PorterError(Exception):
    """Porter could not be reached, or refused the request."""


def mode() -> str | None:
    """``"api"``, ``"portal"``, or None when Porter is not connected."""
    if settings.porter_account_no.strip() and settings.porter_api_key.strip():
        return "api"
    if settings.porter_base_url and settings.porter_email and settings.porter_password:
        return "portal"
    return None


def is_enabled() -> bool:
    return mode() is not None


def can_cancel() -> bool:
    """Only the API can cancel; with the website login, cancel on Porter's site."""
    return mode() == "api"


def _url(path: str) -> str:
    if mode() == "api":
        return settings.porter_api_base.strip().rstrip("/") + "/" + path
    return settings.porter_base_url.rstrip("/") + "/api/" + path


def _login() -> None:
    api = mode() == "api"
    try:
        if api:
            response = httpx.post(
                _url("AuthenticateKey"),
                json={"accountNo": settings.porter_account_no.strip()},
                headers={"x-api-key": settings.porter_api_key.strip(), "Accept": "application/json"},
                timeout=_TIMEOUT_SECONDS,
            )
        else:
            response = httpx.post(
                _url("Account/AuthenticateMyPortal"),
                json={"email": settings.porter_email, "password": settings.porter_password},
                timeout=_TIMEOUT_SECONDS,
            )
        body = response.json()
    except (httpx.HTTPError, ValueError) as exc:
        raise PorterError(f"sign-in failed: {type(exc).__name__}") from exc
    token = body.get("access_token" if api else "accessToken") if isinstance(body, dict) else None
    if response.status_code != 200 or not token:
        message = body.get("message") if isinstance(body, dict) else None
        raise PorterError(f"sign-in refused: {message or response.status_code}")
    claims = {} if api else json.loads(base64.urlsafe_b64decode(token.split(".")[1] + "=="))
    lifetime = int(body.get("expires_in" if api else "expiresIn") or 1200)
    # Renew a minute early so a request never sets off with a token about to lapse.
    _token.update(value=token, expires=time.time() + lifetime - 60, claims=claims, mode=mode())


def _headers() -> dict[str, str]:
    with _lock:
        if not _token["value"] or time.time() >= _token["expires"] or _token["mode"] != mode():
            _login()
        return {"Authorization": f"Bearer {_token['value']}", "Accept": "application/json"}


def _request(method: str, path: str, **kwargs) -> Any:
    for attempt in (1, 2):
        try:
            response = httpx.request(method, _url(path), headers=_headers(), timeout=_TIMEOUT_SECONDS, **kwargs)
        except httpx.HTTPError as exc:
            raise PorterError(f"{path} failed: {type(exc).__name__}") from exc
        if response.status_code == 401 and attempt == 1:
            with _lock:
                _token["value"] = None  # Porter ended the session early: sign in again, once.
            continue
        try:
            body = response.json() if response.content else None
        except ValueError:
            body = response.text
        if response.status_code >= 400:
            message = body.get("message") if isinstance(body, dict) else str(body)[:200]
            raise PorterError(f"{path} refused ({response.status_code}): {message}")
        return body
    raise PorterError(f"{path}: not signed in")


def _cached(key: str, seconds: int, load):
    key = f"{mode()}:{key}"  # never serve one connection's answer to the other
    hit = _cache.get(key)
    if hit and hit[0] > time.time():
        return hit[1]
    value = load()
    _cache[key] = (time.time() + seconds, value)
    return value


def account() -> dict[str, Any]:
    """Branch, customer id and the default pickup address on Porter's side.
    Website login only: through the API the account is implicit in the token."""
    if mode() == "api":
        raise PorterError("the Porter API does not describe the account")

    def load():
        _headers()  # make sure there are claims to read
        claims = _token["claims"]
        customer = _request("GET", "Customer/GetByUserId", params={"id": claims["unique_name"]})
        addresses = _request("GET", "Customer/GetCustomeraddresses", params={"id": customer["encryptedId"]})
        default = next((a for a in addresses if a.get("isDefault")), addresses[0] if addresses else None)
        if default is None:
            raise PorterError("the Porter account has no pickup address; add one in the Porter portal")
        return {
            "branch_id": claims["encryptedBranchId"],
            "customer_id": customer["encryptedId"],
            "pickup_address": default["address"],
        }

    return _cached("account", 3600, load)


def services() -> dict[str, dict[str, str]]:
    """{code: {"id", "name"}} — DS domestic standard, DE express, DF fast track."""
    if mode() == "api":
        return {code: {"id": code, "name": name} for code, name in API_SERVICES.items()}
    return _cached(
        "services",
        6 * 3600,
        lambda: {
            p["productCode"]: {"id": p["encryptedId"], "name": p["name"]}
            for p in _request("GET", "Product/GetAll", params={"id": account()["branch_id"]})
            if p.get("status", True)
        },
    )


def _api_areas() -> list[dict[str, str]]:
    """``GetAllCities`` grouped by city, flattened to the portal's naming
    ("HAWALLY-SALMIYA") so matching works the same either way."""
    rows = _request("GET", "GetAllCities", params={"countryCode": "KW"})
    return [
        {"id": a["areaEncryptedId"], "name": f"{c.get('cityName') or ''}-{a.get('areaName') or ''}"}
        for c in (rows if isinstance(rows, list) else [])
        if isinstance(c, dict)
        for a in c.get("areas") or []
        if isinstance(a, dict) and a.get("areaEncryptedId")
    ]


def areas() -> list[dict[str, str]]:
    """Kuwait's delivery areas as Porter names them, e.g. "HAWALLY-SALMIYA"."""
    if mode() == "api":
        return _cached("areas", 6 * 3600, _api_areas)
    return _cached(
        "areas",
        6 * 3600,
        lambda: [
            {"id": a["encryptedId"], "name": a["name"]}
            for a in _request("GET", "Area/GetAllByCountry", params={"id": "KW"})
        ],
    )


def create_shipment(payload: dict[str, Any]) -> dict[str, Any]:
    """Book the shipment. Returns Porter's record, which carries the awbNo."""
    if mode() == "api":
        body = _request("POST", "Save", json=payload)
        rows = body.get("data") if isinstance(body, dict) else None
        record = rows[0] if isinstance(rows, list) and rows and isinstance(rows[0], dict) else {}
    else:
        record = _request("POST", "Shipment/Save", json=payload)
        body = record
    if not isinstance(record, dict) or not record.get("awbNo"):
        raise PorterError(f"booking returned no tracking number: {str(body)[:200]}")
    return record


def tracking(awb_no: str) -> list[dict[str, Any]]:
    """The shipment's status history. Through the API the events arrive
    newest first under ``shipmentStatuses``; the portal returns its own list."""
    if mode() == "api":
        body = _request("GET", "GetTrackingDetails", params={"awbno": awb_no})
        events = body.get("shipmentStatuses") if isinstance(body, dict) else None
        return [e for e in events if isinstance(e, dict)] if isinstance(events, list) else []
    body = _request(
        "POST", "CustomerShipment/GetTrackingDetailsMyPortal", json={"awbNo": awb_no, "ref2": "", "ref1": "", "cellNo": ""}
    )
    return body if isinstance(body, list) else []


def label(awb_no: str) -> dict[str, str]:
    """The printable label: ``{"url"}`` of Porter's 4x6 PDF through the API
    (valid a few hours), or ``{"html"}`` as the portal prints it."""
    if mode() == "api":
        body = _request("POST", "GetLabelPDF", json={"AwbNo": awb_no, "Type": "url_only", "LabelSize": "label"})
        url = body.get("url") if isinstance(body, dict) else None
        if not isinstance(url, str) or not url.startswith("https://"):
            raise PorterError("Porter returned no label")
        return {"url": url}
    return {"html": label_html([awb_no])}


def label_html(awb_nos: list[str]) -> str:
    """Printable labels, as the HTML page Porter's portal prints."""
    body = _request("POST", "CustomerShipment/ExportBulkLabelsHtml", json=awb_nos)
    html = body.get("data") if isinstance(body, dict) else body
    if not isinstance(html, str) or not html.strip():
        raise PorterError("Porter returned no label")
    return html


def cancel(awb_no: str) -> None:
    """Cancel before the parcel goes out for delivery. API only."""
    if mode() != "api":
        raise PorterError("cancel the booking on Porter's website")
    _request("POST", "CancelShipment", json={"AwbNo": awb_no, "CancelEntirePackage": True})
