"""delivery wording and an international price in Settings; removable staff

Revision ID: f4a81c6d2e95
Revises: e8c47f2b9d13
Create Date: 2026-12-27 10:00:00.000000

The delivery lines at checkout and the "Shipping & returns" text on product
pages were written into the code. They become settings, seeded with what the
shop says today so staff edit the real text instead of a blank box.

Orders to other Gulf countries were charged the Kuwait price. They get their
own, starting at whatever the Kuwait price is now, so nothing jumps on deploy.

users.deleted_at marks a removed staff account. The row stays because orders,
stock movements and the audit log point at it.
"""

import json
from typing import Sequence, Union

import sqlalchemy as sa
from alembic import op


revision: str = "f4a81c6d2e95"
down_revision: Union[str, None] = "e8c47f2b9d13"
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


TEXT = {
    "shipping.text.standard_en": "2–4 working days · Free on orders over {free} KWD",
    "shipping.text.standard_ar": "2–4 أيام عمل · مجاني للطلبات فوق {free} دينار",
    "shipping.text.express_en": "Next-day delivery",
    "shipping.text.express_ar": "توصيل في اليوم التالي",
    "shipping.text.pickup_en": "Ready within 3 hours",
    "shipping.text.pickup_ar": "جاهز خلال 3 ساعات",
    "shipping.text.international_en": "Delivery outside Kuwait",
    "shipping.text.international_ar": "التوصيل خارج الكويت",
    "shipping.text.home_en": "Delivered across Kuwait in 2–4 working days",
    "shipping.text.home_ar": "توصيل إلى جميع مناطق الكويت خلال 2–4 أيام عمل",
    "shipping.text.returns_en": (
        "Free delivery on orders over {free} KWD, 2–4 working days across Kuwait. "
        "Returns accepted within 14 days, in store or by free pickup."
    ),
    "shipping.text.returns_ar": (
        "توصيل مجاني للطلبات فوق {free} دينار، خلال 2–4 أيام عمل داخل الكويت. "
        "الإرجاع متاح خلال 14 يومًا، من الفرع أو باستلام مجاني."
    ),
}


def upgrade() -> None:
    op.add_column("users", sa.Column("deleted_at", sa.TIMESTAMP(timezone=True), nullable=True))

    insert = sa.text(
        'INSERT INTO settings (key, value, "group", is_public, updated_at) '
        "VALUES (:key, CAST(:value AS jsonb), 'shipping', true, now()) "
        "ON CONFLICT (key) DO NOTHING"
    )
    for key, value in TEXT.items():
        op.execute(insert.bindparams(key=key, value=json.dumps(value, ensure_ascii=False)))
    op.execute(
        """
        INSERT INTO settings (key, value, "group", is_public, updated_at)
        SELECT 'shipping.rate.international', value, 'shipping', true, now()
        FROM settings WHERE key = 'shipping.rate.standard'
        ON CONFLICT (key) DO NOTHING
        """
    )


def downgrade() -> None:
    op.execute("DELETE FROM settings WHERE key LIKE 'shipping.text.%' OR key = 'shipping.rate.international'")
    op.drop_column("users", "deleted_at")
