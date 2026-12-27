from __future__ import annotations

import hmac
from decimal import Decimal
from typing import Literal

from fastapi import APIRouter, BackgroundTasks, Depends, Header, Query, Request, status
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import RedirectResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import mailer
from app.database import get_db, run_with_session
from app.config import settings
from app.middleware.error import AuthenticationError, BusinessRuleError
from app.middleware.security import decode_customer_access_token
from app.models.customers import Customer
from app.models.system import Setting
from app.schemas.shop import (
    AccountOrderOut,
    AccountSummaryOut,
    CheckoutIn,
    CheckoutOut,
    ContactIn,
    CouponCheckIn,
    CustomerOut,
    ForgotPasswordIn,
    LoginIn,
    NewsletterSubscribeIn,
    PasswordChangeIn,
    ProfileUpdateIn,
    RegisterIn,
    ResetPasswordIn,
    SessionOut,
    StockCheckIn,
    VariantStockOut,
    WishlistOut,
)
from app.services import (
    account_service,
    checkout_service,
    contact_service,
    coupon_service,
    fx_service,
    payment_service,
    shipping_service,
    shop_service,
)

router = APIRouter(tags=["shop"])

_customer_bearer = HTTPBearer(auto_error=False)


def get_current_customer(
    credentials: HTTPAuthorizationCredentials | None = Depends(_customer_bearer),
    db: Session = Depends(get_db),
) -> Customer:
    """Resolves a shopper from a customer-typed token.

    decode_customer_access_token refuses a staff token outright, so this can
    never hand back a Customer for someone holding admin credentials, and the
    admin's get_current_user refuses a customer token in the same way.
    """
    if credentials is None:
        raise AuthenticationError("Sign in to continue.", code="login_required")
    payload = decode_customer_access_token(credentials.credentials)
    return account_service.get_customer(db, int(payload["sub"]))


def get_optional_customer(
    credentials: HTTPAuthorizationCredentials | None = Depends(_customer_bearer),
    db: Session = Depends(get_db),
) -> Customer | None:
    """The signed-in shopper, or None for a guest. A token that is present but
    invalid is still refused rather than quietly treated as a guest, so an
    expired session is noticed instead of placing an order nobody owns."""
    if credentials is None:
        return None
    payload = decode_customer_access_token(credentials.credentials)
    return account_service.get_customer(db, int(payload["sub"]))


def _context(request: Request, accept_language: str | None) -> tuple[str, str]:
    base_url = settings.public_media_base_url or str(request.base_url).rstrip("/")
    return shop_service.locale_from_header(accept_language), base_url.rstrip("/")


@router.get("/categories/tree")
def category_tree(request: Request, accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    locale, base_url = _context(request, accept_language)
    return shop_service.category_tree(db, locale, base_url)


@router.get("/categories/{slug}/path")
def category_path(slug: str, request: Request, accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    locale, base_url = _context(request, accept_language)
    return shop_service.category_path(db, slug, locale, base_url)


@router.get("/categories/{slug}")
def category(slug: str, request: Request, accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    locale, base_url = _context(request, accept_language)
    return shop_service.category_by_slug(db, slug, locale, base_url)


@router.get("/products/slugs")
def product_slugs(accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    return shop_service.product_slugs(db, shop_service.locale_from_header(accept_language))


_RESERVED_LIST_PARAMS = frozenset(
    {
        "category",
        "q",
        "colour",
        "size",
        "season",
        "min_price",
        "max_price",
        "sort",
        "collection",
        "brand",
        "cursor",
        "limit",
    }
)


@router.get("/products")
def products(
    request: Request,
    category: str | None = None,
    q: str | None = None,
    colour: str | None = None,
    size: str | None = None,
    season: str | None = None,
    min_price: Decimal | None = Query(None, ge=0),
    max_price: Decimal | None = Query(None, ge=0),
    sort: str | None = None,
    collection: str | None = Query(
        None, description="best_sellers | new_arrivals | offers | featured"
    ),
    brand: str | None = Query(None, description="Brand slug"),
    cursor: str | None = None,
    limit: int = Query(24, ge=1, le=100),
    accept_language: str | None = Header(None),
    db: Session = Depends(get_db),
):
    locale, base_url = _context(request, accept_language)
    # Any query parameter that is not one of this endpoint's own is read as an
    # option filter keyed by that option's code, so a third option created in
    # the admin filters the listing without a change here.
    extra_options = {
        key: value
        for key, value in request.query_params.items()
        if key not in _RESERVED_LIST_PARAMS and value
    }
    return shop_service.product_list(
        db,
        locale,
        base_url,
        category=category,
        q=q,
        colour=colour,
        size=size,
        season=season,
        options=extra_options,
        min_price=min_price,
        max_price=max_price,
        sort=sort,
        collection=collection,
        brand=brand,
        cursor=cursor,
        limit=limit,
    )


@router.get("/products/{slug}/related")
def related_products(slug: str, request: Request, accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    locale, base_url = _context(request, accept_language)
    return shop_service.related_products(db, slug, locale, base_url)


@router.get("/products/{slug}/reviews")
def reviews(slug: str):
    return {
        "items": [],
        "next_cursor": None,
        "summary": {"average": 0, "count": 0, "distribution": {str(value): 0 for value in range(1, 6)}},
    }


@router.get("/products/{slug}")
def product(slug: str, request: Request, accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    locale, base_url = _context(request, accept_language)
    return shop_service.product_detail(db, slug, locale, base_url)


@router.post("/cart/coupon")
def check_coupon(payload: CouponCheckIn, db: Session = Depends(get_db)):
    """Advisory quote for the cart's coupon box. The binding check happens at
    checkout, inside the order's transaction — a code exhausted in between
    still fails there."""
    return coupon_service.quote(db, payload.code, payload.subtotal)


@router.get("/settings")
def public_settings(db: Session = Depends(get_db)):
    """Only settings flagged is_public. The storefront renders these (the CR and
    VAT numbers in the footer, the free-shipping threshold in the cart), so
    anything not explicitly public must never reach it."""
    rows = db.execute(select(Setting).where(Setting.is_public.is_(True))).scalars()
    return {row.key: row.value for row in rows}


@router.get("/currencies")
def currencies(db: Session = Depends(get_db)):
    """Currencies a price can be shown in, with today's rate per 1 KWD.
    Display only: the shop charges in KWD."""
    return fx_service.currencies(db)


@router.get("/brands")
def brands(request: Request, accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    """Brands that have at least one product, most stocked first."""
    locale, base_url = _context(request, accept_language)
    return shop_service.brand_list(db, locale, base_url)


@router.get("/brands/{slug}")
def brand(slug: str, request: Request, accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    locale, base_url = _context(request, accept_language)
    return shop_service.brand_detail(db, slug, locale, base_url)


@router.get("/collections/{code}")
def collection(code: str, request: Request, accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    locale, base_url = _context(request, accept_language)
    return shop_service.collection(db, code, locale, base_url)


@router.post("/stock/check", response_model=list[VariantStockOut])
def check_stock(payload: StockCheckIn, db: Session = Depends(get_db)) -> list[dict]:
    """Live quantities for the cart to clamp its steppers against. Advisory
    only — the authoritative check is the conditional decrement inside
    POST /checkout, which is what actually stops an oversell."""
    return shop_service.variant_stock(db, payload.variant_ids)


@router.post("/checkout", response_model=CheckoutOut, status_code=status.HTTP_201_CREATED)
def checkout(
    payload: CheckoutIn,
    accept_language: str | None = Header(None),
    customer: Customer | None = Depends(get_optional_customer),
    db: Session = Depends(get_db),
):
    """Create the order and take its stock in one transaction. Guests may
    check out: their order is tied to the email they give, not an account.

    Returns 409 with code=insufficient_stock and details.available when a line
    cannot be filled, so the cart can say "only N left" and correct itself
    rather than failing blankly. No order is created in that case.
    """
    order = checkout_service.create_order(
        db,
        payload,
        locale=shop_service.locale_from_header(accept_language),
        customer_id=customer.id if customer else None,
        customer_email=customer.email if customer else None,
    )
    payment_url = None
    if payload.payment_method_code == payment_service.ONLINE_METHOD:
        payment_url = payment_service.begin(db, order, customer_name=payload.shipping_address.full_name)
    return {
        "payment_url": payment_url,
        "order_number": order.order_number,
        "status": order.status,
        "payment_status": order.payment_status,
        "email": order.email,
        "totals": {
            "subtotal": order.subtotal,
            "discount_total": order.discount_total,
            "shipping_total": order.shipping_total,
            "tax_total": order.tax_total,
            "grand_total": order.grand_total,
        },
    }


@router.get("/shipping-methods")
def shipping_methods(accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    return shop_service.shipping_methods(db, shop_service.locale_from_header(accept_language))


@router.get("/payment-methods")
def payment_methods(accept_language: str | None = Header(None)):
    return shop_service.payment_methods(shop_service.locale_from_header(accept_language))


@router.api_route("/payments/hesabe/return", methods=["GET", "POST"], include_in_schema=False)
def hesabe_return(order: str, data: str | None = None, db: Session = Depends(get_db)):
    """Where Hesabe sends the customer back to, paid or not. Trusts nothing in
    the URL: payment_service asks Hesabe what actually happened."""
    return RedirectResponse(payment_service.handle_return(db, order, data), status.HTTP_303_SEE_OTHER)


@router.post("/payments/hesabe/webhook", include_in_schema=False)
async def hesabe_webhook(request: Request, db: Session = Depends(get_db)):
    """Always 200: the body is only a prompt to go and ask Hesabe, so there is
    nothing a retry could add."""
    await run_in_threadpool(payment_service.handle_webhook, db, await request.body())
    return {"received": True}


@router.post("/shipping/porter/webhook", include_in_schema=False)
async def porter_webhook(request: Request, db: Session = Depends(get_db)):
    """Porter Express pushes a parcel's status change here with the agreed key in
    ``x-api-key``. A wrong or missing key is refused; anything else gets 200 so
    Porter does not retry, and the status is read back from Porter itself."""
    expected = settings.porter_webhook_key
    given = request.headers.get("x-api-key", "")
    if not expected or not hmac.compare_digest(given.encode(), expected.encode()):
        raise AuthenticationError("invalid key")
    try:
        payload = await request.json()
    except ValueError:
        payload = None
    await run_in_threadpool(shipping_service.handle_webhook, db, payload)
    return {"received": True}


@router.get("/stores")
def stores(accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    return shop_service.stores(db, shop_service.locale_from_header(accept_language))


@router.get("/regions")
def regions(accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    """Kuwait's governorates. Ids are slugs shared with /cities."""
    return shop_service.regions(db, shop_service.locale_from_header(accept_language))


@router.get("/cities")
def cities(
    region_id: str | None = Query(None, description="Governorate slug from /regions"),
    accept_language: str | None = Header(None),
    db: Session = Depends(get_db),
):
    """Areas, optionally within one governorate."""
    return shop_service.cities(
        db, shop_service.locale_from_header(accept_language), region_id
    )


@router.get("/banners")
def banners(
    placement: Literal["home_hero"] = Query(..., description="Homepage hero slider"),
    request: Request = None,
    accept_language: str | None = Header(None),
    db: Session = Depends(get_db),
):
    locale, base_url = _context(request, accept_language)
    return shop_service.banners(db, placement, locale, base_url)


@router.get("/menus/{code}")
def menu(code: str, accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    return shop_service.menu(db, code, shop_service.locale_from_header(accept_language))


@router.get("/pages/slugs")
def page_slugs(accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    return shop_service.page_slugs(db, shop_service.locale_from_header(accept_language))


@router.get("/pages/{slug}")
def page(slug: str, accept_language: str | None = Header(None), db: Session = Depends(get_db)):
    return shop_service.page(db, slug, shop_service.locale_from_header(accept_language))


@router.post("/newsletter", status_code=status.HTTP_201_CREATED)
def subscribe(
    payload: NewsletterSubscribeIn,
    accept_language: str | None = Header(None),
    db: Session = Depends(get_db),
):
    """The footer's "Join the list" box. Signing up twice is not an error, and
    an address that once unsubscribed is simply put back on."""
    locale = shop_service.locale_from_header(accept_language)
    contact_service.subscribe(db, payload.email, locale)
    return {"ok": True}


@router.post("/contact", status_code=status.HTTP_201_CREATED)
def contact(
    payload: ContactIn,
    accept_language: str | None = Header(None),
    db: Session = Depends(get_db),
) -> dict:
    """The Contact Us form. Unauthenticated by design — the page's whole point
    is being reachable without an account."""
    row = contact_service.create_message(
        db, payload, shop_service.locale_from_header(accept_language)
    )
    return {"id": str(row.id)}


# --------------------------------------------------------------------------
# Customer accounts and wishlist
# --------------------------------------------------------------------------


@router.post("/account/register", response_model=SessionOut, status_code=status.HTTP_201_CREATED)
def register(payload: RegisterIn, db: Session = Depends(get_db)):
    """Creates the account and signs the shopper straight in — making someone
    who just chose a password type it again immediately is friction with no
    security benefit."""
    customer, token = account_service.register(db, payload)
    return {"token": token, "customer": _customer_payload(customer)}


@router.post("/account/login", response_model=SessionOut)
def login(payload: LoginIn, db: Session = Depends(get_db)):
    customer, token = account_service.login(db, payload.email, payload.password)
    return {"token": token, "customer": _customer_payload(customer)}


@router.post("/account/forgot-password", status_code=status.HTTP_202_ACCEPTED)
def forgot_password(
    payload: ForgotPasswordIn,
    background: BackgroundTasks,
    accept_language: str | None = Header(None),
) -> dict:
    """The same answer whether or not the account exists."""
    if not mailer.is_enabled():
        raise BusinessRuleError(
            "Password reset by email is not available right now.", code="email_unavailable"
        )
    background.add_task(
        run_with_session,
        account_service.request_password_reset,
        payload.email,
        shop_service.locale_from_header(accept_language),
    )
    return {"ok": True}


@router.post("/account/reset-password", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def reset_password(payload: ResetPasswordIn, db: Session = Depends(get_db)) -> None:
    account_service.reset_password(db, payload.token, payload.new_password)


@router.get("/account/me", response_model=CustomerOut)
def me(customer: Customer = Depends(get_current_customer)):
    return _customer_payload(customer)


@router.get("/wishlist", response_model=WishlistOut)
def get_wishlist(
    customer: Customer = Depends(get_current_customer), db: Session = Depends(get_db)
):
    return {"product_ids": account_service.wishlist_product_ids(db, customer.id)}


@router.post("/wishlist/{product_id}", response_model=WishlistOut)
def add_to_wishlist(
    product_id: int,
    customer: Customer = Depends(get_current_customer),
    db: Session = Depends(get_db),
):
    account_service.add_to_wishlist(db, customer.id, product_id)
    return {"product_ids": account_service.wishlist_product_ids(db, customer.id)}


@router.delete("/wishlist/{product_id}", response_model=WishlistOut)
def remove_from_wishlist(
    product_id: int,
    customer: Customer = Depends(get_current_customer),
    db: Session = Depends(get_db),
):
    account_service.remove_from_wishlist(db, customer.id, product_id)
    return {"product_ids": account_service.wishlist_product_ids(db, customer.id)}


def _customer_payload(customer: Customer) -> dict:
    return {
        "id": customer.id,
        "email": customer.email,
        "first_name": customer.first_name,
        "last_name": customer.last_name,
        "phone": customer.phone_e164,
    }


@router.patch("/account/profile", response_model=CustomerOut)
def update_profile(
    payload: ProfileUpdateIn,
    customer: Customer = Depends(get_current_customer),
    db: Session = Depends(get_db),
):
    updated = account_service.update_profile(db, customer.id, payload)
    return _customer_payload(updated)


@router.post("/account/password", status_code=status.HTTP_204_NO_CONTENT, response_model=None)
def change_password(
    payload: PasswordChangeIn,
    customer: Customer = Depends(get_current_customer),
    db: Session = Depends(get_db),
) -> None:
    account_service.change_password(
        db, customer.id, payload.current_password, payload.new_password
    )


@router.get("/account/orders", response_model=list[AccountOrderOut])
def account_orders(
    customer: Customer = Depends(get_current_customer), db: Session = Depends(get_db)
):
    return [
        {
            "id": str(order.id),
            "order_number": order.order_number,
            "status": order.status,
            "placed_at": order.placed_at,
            "item_count": order.item_count,
            "grand_total": order.grand_total,
        }
        for order in account_service.list_orders(db, customer.id)
    ]


@router.get("/account/summary", response_model=AccountSummaryOut)
def account_summary(
    customer: Customer = Depends(get_current_customer), db: Session = Depends(get_db)
):
    """Counts behind each card on the account landing page."""
    from app.models.customers import CustomerAddress
    from sqlalchemy import func, select as sa_select

    address_count = db.execute(
        sa_select(func.count())
        .select_from(CustomerAddress)
        .where(CustomerAddress.customer_id == customer.id)
    ).scalar_one()

    return {
        "order_count": len(account_service.list_orders(db, customer.id)),
        "wishlist_count": len(account_service.wishlist_product_ids(db, customer.id)),
        "address_count": address_count,
    }


@router.get("/account/orders/{order_number}")
def account_order_detail(
    order_number: str,
    request: Request,
    accept_language: str | None = Header(None),
    customer: Customer = Depends(get_current_customer),
    db: Session = Depends(get_db),
):
    """One of the caller's own orders. Scoped by customer_id in the query, so
    guessing another shopper's order number returns 404, not their receipt."""
    locale, base_url = _context(request, accept_language)
    return account_service.get_order_detail(
        db, customer.id, order_number, base_url, locale=locale
    )


@router.get("/account/addresses")
def account_addresses(
    customer: Customer = Depends(get_current_customer), db: Session = Depends(get_db)
):
    return account_service.list_addresses(db, customer.id)
