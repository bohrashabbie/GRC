"""Password resets, removing staff, and finding customers by name."""

from __future__ import annotations

import re
import uuid
from datetime import datetime, timezone

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from app import cache, mailer
from app.config import settings
from app.main import app
from app.middleware.error import AuthenticationError, BusinessRuleError, NotFoundError
from app.middleware.security import hash_password, verify_password
from app.models.auth import AuditLog, Role, User, UserRole
from app.models.customers import Customer
from app.services import account_service, auth_service, customer_service


@pytest.fixture
def outbox(monkeypatch):
    sent: list[tuple[str, str, str]] = []
    monkeypatch.setattr(mailer, "send", lambda *message: sent.append(message))
    cache._last_allowed.clear()
    return sent


@pytest.fixture
def customer(session):
    row = Customer(
        email=f"{uuid.uuid4().hex}@example.com", first_name="Abbas", last_name="Kuwaiti",
        phone_e164=f"+9655{uuid.uuid4().int % 10**7:07d}", password_hash=hash_password("old-password"),
        locale_pref="en",
    )
    session.add(row)
    session.commit()
    yield row
    session.rollback()
    session.execute(delete(Customer).where(Customer.id == row.id))
    session.commit()


@pytest.fixture
def staff(session):
    made: list[int] = []

    def make(role: str | None = None) -> User:
        user = User(email=f"{uuid.uuid4().hex}@example.com", full_name="Test Staff", password_hash=hash_password("old-password"))
        session.add(user)
        session.flush()
        if role:
            found = session.execute(select(Role).where(Role.code == role)).scalar_one_or_none()
            if found is None:
                pytest.skip("Roles are not seeded.")
            session.add(UserRole(user_id=user.id, role_id=found.id, granted_at=datetime.now(timezone.utc)))
        session.commit()
        made.append(user.id)
        return user

    yield make
    session.rollback()
    session.execute(delete(AuditLog).where(AuditLog.entity_type == "user", AuditLog.entity_id.in_(made)))
    session.execute(delete(User).where(User.id.in_(made)))
    session.commit()


def _token(message) -> str:
    return re.search(r"token=(\S+)", message[2]).group(1)


def test_a_customer_resets_a_forgotten_password_once(session, customer, outbox):
    account_service.request_password_reset(session, customer.email.upper(), "en")
    assert outbox[0][0] == customer.email
    assert "/en/account/reset-password?token=" in outbox[0][2]
    token = _token(outbox[0])

    account_service.reset_password(session, token, "new-password")
    assert verify_password("new-password", customer.password_hash)
    with pytest.raises(AuthenticationError):  # the link is spent
        account_service.reset_password(session, token, "another-password")
    with pytest.raises(AuthenticationError):
        account_service.reset_password(session, "nonsense", "another-password")


def test_resets_stay_quiet_about_unknown_emails_and_do_not_flood(session, customer, outbox):
    account_service.request_password_reset(session, "nobody@example.com", "en")
    assert outbox == []
    account_service.request_password_reset(session, customer.email, "en")
    account_service.request_password_reset(session, customer.email, "en")
    assert len(outbox) == 1


def test_a_login_token_is_not_a_reset_token(session, customer):
    from app.middleware.security import create_customer_access_token

    with pytest.raises(AuthenticationError):
        account_service.reset_password(session, create_customer_access_token(customer.id), "new-password")


def test_forgot_password_endpoints(session, customer, outbox, monkeypatch):
    client = TestClient(app)
    for path in ("/shop/v1/account/forgot-password", "/api/v1/auth/password-reset/request"):
        assert client.post(path, json={"email": customer.email}).status_code == 202
    assert len(outbox) == 1  # the shopper's; no staff account has that address

    reply = client.post("/shop/v1/account/reset-password", json={"token": _token(outbox[0]), "new_password": "new-password"})
    assert reply.status_code == 204

    # Production without a mail server says so instead of promising an email.
    monkeypatch.setattr(settings, "env", "production")
    monkeypatch.setattr(settings, "smtp_host", None)
    reply = client.post("/shop/v1/account/forgot-password", json={"email": customer.email})
    assert reply.json()["code"] == "email_unavailable"


def test_staff_reset_their_password(session, staff, outbox):
    user = staff()
    auth_service.request_password_reset(session, user.email, None, "en")
    assert "/en/reset-password?token=" in outbox[0][2]
    auth_service.confirm_password_reset(session, _token(outbox[0]), "new-password")
    assert auth_service.authenticate(session, user.email, "new-password").id == user.id


def test_removed_staff_are_gone_and_their_email_is_free(session, staff):
    owner, user = staff("owner"), staff()
    email = user.email
    _, refresh = auth_service.issue_session(session, user, ip=None, user_agent=None)

    auth_service.remove_user(session, user.id, owner.id)

    with pytest.raises(NotFoundError):
        auth_service.get_user(session, user.id)
    with pytest.raises(AuthenticationError):
        auth_service.authenticate(session, email, "old-password")
    with pytest.raises(AuthenticationError):
        auth_service.rotate_refresh_token(session, refresh)
    assert session.execute(select(User).where(User.email == email)).first() is None


def test_nobody_deletes_themselves_and_only_owners_delete_owners(session, staff):
    owner, other = staff("owner"), staff()
    with pytest.raises(BusinessRuleError) as exc:
        auth_service.remove_user(session, owner.id, owner.id)
    assert exc.value.code == "cannot_delete_self"
    with pytest.raises(BusinessRuleError) as exc:
        auth_service.remove_user(session, owner.id, other.id)
    assert exc.value.code == "owner_only"


@pytest.mark.parametrize("query", ["abbas", "Abbas Kuwaiti", "kuwaiti abbas", "  abb   kuw "])
def test_customers_are_found_by_full_name(session, customer, query):
    found = session.execute(select(Customer.id).where(customer_service.search_filter(query))).scalars().all()
    assert customer.id in found


def test_customers_are_found_by_a_spaced_phone_number(session, customer):
    local = customer.phone_e164[4:]
    query = f"{local[:4]} {local[4:]}"
    found = session.execute(select(Customer.id).where(customer_service.search_filter(query))).scalars().all()
    assert found == [customer.id]
    assert not session.execute(
        select(Customer.id).where(Customer.id == customer.id, customer_service.search_filter("Abbas Nobody"))
    ).all()
