"""Order creation from the storefront cart.

This is the only place an order comes into existence, and the only place stock
leaves. The two happen in one transaction on purpose: an order that exists
without its stock having been taken, or stock taken without an order, are both
worse than a failed checkout.

Nothing about money comes from the browser. The client sends variant ids and
quantities; every price, VAT figure and shipping charge is re-read or
recomputed here, and the line snapshots (Hard Rule 7) are written from those
server-side values so a historical order never has to join back to the live
catalog to reproduce its own total.
"""

from __future__ import annotations

from datetime import date, datetime, timezone
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session, selectinload

from app import hesabe, kuwait
from app.middleware.error import BusinessRuleError, NotFoundError
from app.models.catalog import (
    Option,
    OptionValue,
    OptionValueTranslation,
    Product,
    ProductTranslation,
    TaxRate,
    Variant,
    VariantOptionValue,
)
from app.models.orders import Order, OrderAddress, OrderItem, OrderStatusHistory, Payment
from app.services import coupon_service, inventory_service, system_service

# The store sells in Kuwait, which levies no VAT — so the fallback is zero, not
# a rate. This used to be 0.1500 looked up against country_code "SA" while every
# address written here is "KW", so the lookup never matched and every order was
# recording a 15% Saudi tax figure against a Kuwaiti sale.
#
# Both are settings, because the day a rate does apply it must be changeable
# without a deploy. Stored as a fraction per Hard Rule 1, never as 15.
DEFAULT_TAX_COUNTRY = "KW"
DEFAULT_VAT_RATE = Decimal("0")

# Shipping prices staff can change, with these as the fallback when the setting
# has never been written. shipping_zones/methods/rates remain out of scope; what
# is not acceptable is trusting the price the browser sends, so the number is
# always resolved here.
#
# `shipping.free_threshold` already existed as a setting and was read by nobody
# — the admin showed 300 while checkout charged against a hardcoded 200. Every
# one of these is now looked up per request, so what the settings page says is
# what a customer is actually charged.
DEFAULT_SHIPPING_RATES: dict[str, Decimal] = {
    "standard": Decimal("25.00"),
    "express": Decimal("45.00"),
    "pickup": Decimal("0.00"),
    "international": Decimal("25.00"),
}
SHIPPING_METHODS = DEFAULT_SHIPPING_RATES  # the set of valid method ids
DEFAULT_FREE_SHIPPING_THRESHOLD = Decimal("25.00")
FREE_SHIPPING_METHOD = "standard"
# The only method for an address outside Kuwait, and never one inside it: its
# own price, and never free.
INTERNATIONAL_METHOD = "international"


def shipping_rate(db: Session, method_id: str) -> Decimal:
    """Staff-set price for one method, falling back to the built-in rate."""
    return system_service.decimal_setting(
        db, f"shipping.rate.{method_id}", DEFAULT_SHIPPING_RATES[method_id]
    )

MAX_LINES_PER_ORDER = 50


def enabled_payment_methods() -> list[str]:
    """Methods that can actually complete. Payment is online only; without
    Hesabe keys nothing can be paid, so nothing is offered rather than a
    checkout that cannot finish. The storefront reads this same list, so the
    two cannot drift."""
    return ["online"] if hesabe.is_enabled() else []


#: Countries we deliver to, with their names for the order snapshot. Store
#: pickup is in Kuwait, so it is never offered for an address elsewhere.
DELIVERY_COUNTRIES = {
    "KW": ("Kuwait", "الكويت"),
    "SA": ("Saudi Arabia", "السعودية"),
    "AE": ("United Arab Emirates", "الإمارات"),
    "QA": ("Qatar", "قطر"),
    "BH": ("Bahrain", "البحرين"),
    "OM": ("Oman", "عُمان"),
}


def _money(value: Decimal) -> Decimal:
    return Decimal(value).quantize(Decimal("0.001"), rounding=ROUND_HALF_UP)


def _tax_rate(db: Session, tax_class: str) -> Decimal:
    """Today's rate for a tax class in the store's tax country, or the default.
    Snapshotted onto every line so a rate change never rewrites history."""
    today = date.today()
    country = str(
        system_service.setting_value(db, "tax.country_code", DEFAULT_TAX_COUNTRY)
    ).upper()
    rate = db.execute(
        select(TaxRate.rate)
        .where(
            TaxRate.country_code == country,
            TaxRate.tax_class == tax_class,
            TaxRate.valid_from <= today,
            (TaxRate.valid_to.is_(None)) | (TaxRate.valid_to >= today),
        )
        .order_by(TaxRate.valid_from.desc())
        .limit(1)
    ).scalar_one_or_none()
    if rate is not None:
        return Decimal(rate)
    return system_service.decimal_setting(db, "tax.default_rate", DEFAULT_VAT_RATE)


def _options_snapshot(db: Session, variant_id: int, locale: str) -> dict:
    """{option code: value label} frozen at purchase time, so renaming a colour
    in the admin never changes what an old order says was bought."""
    rows = db.execute(
        select(Option.code, OptionValue.code, OptionValueTranslation.label)
        .join(VariantOptionValue, VariantOptionValue.option_value_id == OptionValue.id)
        .join(Option, Option.id == OptionValue.option_id)
        .join(
            OptionValueTranslation,
            (OptionValueTranslation.option_value_id == OptionValue.id)
            & (OptionValueTranslation.locale == locale),
            isouter=True,
        )
        .where(VariantOptionValue.variant_id == variant_id)
    ).all()
    return {option_code: (label or value_code) for option_code, value_code, label in rows}


def _product_name(product: Product, locale: str) -> str:
    by_locale = {row.locale: row.name for row in product.translations}
    return by_locale.get(locale) or by_locale.get("ar") or by_locale.get("en") or f"Product {product.id}"


def free_shipping_threshold(db: Session) -> Decimal:
    """Order value from which standard delivery is free. Staff set it in Settings."""
    return system_service.decimal_setting(
        db, "shipping.free_threshold", DEFAULT_FREE_SHIPPING_THRESHOLD
    )


def _shipping_total(db: Session, method_id: str, subtotal: Decimal) -> Decimal:
    if method_id not in SHIPPING_METHODS:
        raise BusinessRuleError(
            f"Unknown shipping method '{method_id}'.",
            code="unknown_shipping_method",
            details={"allowed": sorted(SHIPPING_METHODS)},
        )
    price = shipping_rate(db, method_id)
    threshold = system_service.decimal_setting(
        db, "shipping.free_threshold", DEFAULT_FREE_SHIPPING_THRESHOLD
    )
    # Only the standard method is waived by the threshold — express stays paid,
    # matching what the cart shows the shopper.
    if method_id == FREE_SHIPPING_METHOD and subtotal >= threshold:
        return Decimal("0.00")
    return price


def create_order(
    db: Session,
    data,
    *,
    locale: str = "ar",
    customer_id: int | None = None,
    customer_email: str | None = None,
) -> Order:
    """Create an order and take its stock, atomically.

    Stock is re-checked here and nowhere else that matters: the quantity the
    product page showed may be minutes old, and the quantity the client sends
    is never trusted. If any line cannot be satisfied the whole transaction
    rolls back — no order row, no partial decrement from the lines that had
    already succeeded.
    """
    if not data.lines:
        raise BusinessRuleError("Cannot place an order with an empty cart.", code="empty_cart")
    enabled = enabled_payment_methods()
    if data.payment_method_code not in enabled:
        raise BusinessRuleError(
            "Online payment is not available right now, so the order cannot be placed.",
            code="payment_method_unavailable",
            details={"enabled": enabled},
        )
    country = getattr(data.shipping_address, "country_code", "KW")
    if country != "KW" and data.shipping_method_id == "pickup":
        raise BusinessRuleError(
            "Store pickup is only available for addresses in Kuwait.",
            code="pickup_kuwait_only",
        )
    if (country != "KW") != (data.shipping_method_id == INTERNATIONAL_METHOD):
        raise BusinessRuleError(
            "Please choose the delivery option again: it does not match the delivery country.",
            code="shipping_country_mismatch",
        )
    if len(data.lines) > MAX_LINES_PER_ORDER:
        raise BusinessRuleError(
            f"An order can hold at most {MAX_LINES_PER_ORDER} lines (got {len(data.lines)}).",
            code="too_many_lines",
        )

    variant_ids = [line.variant_id for line in data.lines]
    variants = {
        variant.id: variant
        for variant in db.execute(
            select(Variant).where(Variant.id.in_(variant_ids), Variant.is_active.is_(True))
        ).scalars()
    }
    missing = [variant_id for variant_id in variant_ids if variant_id not in variants]
    if missing:
        raise NotFoundError(
            "Some items are no longer available.",
            details={"variant_ids": missing},
        )

    products = {
        product.id: product
        for product in db.execute(
            select(Product)
            .where(Product.id.in_({v.product_id for v in variants.values()}))
            .options(selectinload(Product.translations))
        ).scalars()
    }
    inactive = [
        variant_id
        for variant_id, variant in variants.items()
        if products[variant.product_id].status != "active"
    ]
    if inactive:
        raise NotFoundError(
            "Some items are no longer available.",
            details={"variant_ids": inactive},
        )

    # Reserve the id up front so order_number can be built from it and be
    # unique without a second UPDATE or a racy count(*).
    order_id = db.execute(select(func.nextval("orders_id_seq"))).scalar_one()
    now = datetime.now(timezone.utc)

    order = Order(
        id=order_id,
        order_number=f"GRC-{order_id + 10_000}",
        # Attached to the shopper when they are signed in, which they always
        # are now that the cart requires an account. Without this the order
        # exists but belongs to nobody, and never appears under My Orders.
        customer_id=customer_id,
        # The authenticated account is authoritative. The request still
        # carries email for backwards compatibility with the checkout shape.
        email=customer_email or data.email,
        phone_e164=data.shipping_address.phone,
        status="pending",
        payment_status="unpaid",
        fulfilment_status="unfulfilled",
        currency="KWD",
        locale=locale,
        shipping_method_code=data.shipping_method_id,
        placed_at=now,
    )
    db.add(order)

    subtotal = Decimal("0.00")
    for line in data.lines:
        variant = variants[line.variant_id]
        product = products[variant.product_id]
        unit_price = Decimal(variant.price if variant.price is not None else product.base_price)
        line_total = _money(unit_price * line.quantity)
        subtotal += line_total

        db.add(
            OrderItem(
                order_id=order_id,
                variant_id=variant.id,
                product_id=product.id,
                sku_snapshot=variant.sku,
                name_snapshot=_product_name(product, locale),
                options_snapshot=_options_snapshot(db, variant.id, locale),
                unit_price_snapshot=_money(unit_price),
                tax_rate_snapshot=_tax_rate(db, product.tax_class),
                qty=line.quantity,
                line_total=line_total,
            )
        )

    subtotal = _money(subtotal)

    # The code is re-validated and counted here, inside the order's own
    # transaction — never trusting a discount the browser calculated. A code
    # exhausted between the cart quoting it and this moment fails now.
    discount_total = Decimal("0.00")
    if data.coupon_code:
        # The redemption's only tie to the order is a bare foreign key, so the
        # order row must be written first or the insert order is left to chance.
        db.flush()
        discount_total = coupon_service.redeem(
            db,
            data.coupon_code,
            subtotal,
            order_id=order_id,
            customer_id=order.customer_id,
        )
        order.coupon_code_snapshot = data.coupon_code.strip()

    shipping_total = _shipping_total(db, data.shipping_method_id, subtotal)
    # The discount comes off goods, not delivery, so the free-shipping
    # threshold is judged on the pre-discount subtotal above.
    grand_total = _money(subtotal - discount_total + shipping_total)
    # Customer-facing prices are VAT-inclusive, so VAT is extracted from the
    # total rather than added to it (Hard Rule 1).
    vat_rate = _tax_rate(db, "standard")
    tax_total = _money(grand_total - (grand_total / (Decimal("1") + vat_rate)))

    order.subtotal = subtotal
    order.discount_total = discount_total
    order.shipping_total = shipping_total
    order.tax_total = tax_total
    order.grand_total = grand_total

    address = data.shipping_address
    if country == "KW":
        # Governorate and area names are resolved from their slugs rather than
        # taken from the request, so the snapshot can never carry a label that
        # disagrees with the code the shopper actually picked.
        governorate_name = kuwait.governorate_name(address.governorate_id, locale)
        area_name = kuwait.area_name(address.area_id, locale)
        if governorate_name is None or area_name is None:
            raise BusinessRuleError(
                "Unknown governorate or area for this delivery address.",
                code="unknown_delivery_area",
                details={"governorate_id": address.governorate_id, "area_id": address.area_id},
            )
        city, region_name, district = area_name, governorate_name, f"Block {address.block}"
    else:
        name_en, name_ar = DELIVERY_COUNTRIES[country]
        block = f"Block {address.block.strip()}, " if (address.block or "").strip() else ""
        city = address.city.strip()
        region_name = name_ar if locale == "ar" else name_en
        district = f"{block}{address.district.strip()}"

    db.add(
        OrderAddress(
            order_id=order_id,
            type="shipping",
            recipient_name=address.full_name,
            phone_e164=address.phone,
            # Gulf addresses have no street numbering to speak of, so the
            # building and the street are the two lines that matter, and the
            # block is the district-level division above them.
            line1=f"Street {address.street}, Building {address.building}",
            line2=address.extra_directions,
            district=district,
            city=city,
            region_name=region_name,
            postal_code=None,
            country_code=country,
            national_short_address=None,
        )
    )
    # Keep the shopper's address book in step with what they actually ordered
    # to, so /account/addresses fills itself instead of staying empty forever.
    # It is built around Kuwait's governorates, so other countries are skipped.
    if customer_id is not None and country == "KW":
        _remember_address(db, customer_id, address, region_name, city)

    db.add(
        OrderStatusHistory(
            order_id=order_id,
            field="status",
            from_value=None,
            to_value="pending",
            actor_type="customer",
            actor_user_id=None,
            reason="Order placed",
        )
    )
    # Cash on delivery: nothing is charged online, so the payment row records
    # an amount that is *pending collection on delivery* rather than a capture
    # that was attempted and succeeded. The admin marks it captured when the
    # driver hands the cash over. Online starts as `initiated` and only
    # payment_service moves it on, once Hesabe itself confirms the money.
    is_online = data.payment_method_code == "online"
    if is_online and not hesabe.MIN_AMOUNT <= grand_total <= hesabe.MAX_AMOUNT:
        raise BusinessRuleError(
            f"Online payment takes {hesabe.MIN_AMOUNT} to {hesabe.MAX_AMOUNT} KWD; this order is {grand_total}.",
            code="amount_out_of_range",
        )
    db.add(
        Payment(
            order_id=order_id,
            provider="hesabe" if is_online else "cash_on_delivery",
            method=data.payment_method_code,
            amount=grand_total,
            currency="KWD",
            status="initiated" if is_online else "pending",
            idempotency_key=f"order-{order_id}-initial",
        )
    )

    # Last thing before the commit, and inside the same transaction: if this
    # raises, everything above is rolled back with it.
    inventory_service.decrement_for_order(
        db,
        lines=[(line.variant_id, line.quantity) for line in data.lines],
        order_id=order_id,
        locale=locale,
    )

    db.commit()
    db.refresh(order)
    return order


def _remember_address(db: Session, customer_id: int, address, governorate_name: str, area_name: str) -> None:
    """Upsert this delivery address into the customer's saved addresses.

    Matched on the parts that identify a building — governorate, area, block,
    street, building — so ordering twice to the same place does not fill the
    address book with duplicates, while a genuinely different address is added.
    """
    from app.models.customers import CustomerAddress
    from app.models.catalog import Region

    region_id = db.execute(
        select(Region.id).where(Region.code == address.governorate_id)
    ).scalar_one_or_none()
    if region_id is None:
        # No row to point the FK at. Skipping is right: an order that succeeded
        # must not fail because a convenience feature could not run.
        return

    line1 = f"Street {address.street}, Building {address.building}"
    district = f"Block {address.block}"

    existing = db.execute(
        select(CustomerAddress).where(
            CustomerAddress.customer_id == customer_id,
            CustomerAddress.region_id == region_id,
            CustomerAddress.city == area_name,
            CustomerAddress.district == district,
            CustomerAddress.line1 == line1,
        )
    ).scalar_one_or_none()
    if existing is not None:
        existing.recipient_name = address.full_name
        existing.phone_e164 = address.phone
        existing.line2 = address.extra_directions
        return

    is_first = (
        db.execute(
            select(func.count())
            .select_from(CustomerAddress)
            .where(CustomerAddress.customer_id == customer_id)
        ).scalar_one()
        == 0
    )
    db.add(
        CustomerAddress(
            customer_id=customer_id,
            recipient_name=address.full_name,
            phone_e164=address.phone,
            line1=line1,
            line2=address.extra_directions,
            district=district,
            city=area_name,
            region_id=region_id,
            postal_code=None,
            country_code="KW",
            national_short_address=None,
            is_default_shipping=is_first,
            is_default_billing=is_first,
        )
    )
