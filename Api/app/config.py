from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8")

    env: str = "development"

    database_url: str

    jwt_secret_key: str
    jwt_algorithm: str = "HS256"
    access_token_expire_minutes: int = 15
    refresh_token_expire_days: int = 30

    upload_dir: str = "./uploads"
    public_media_base_url: str | None = None

    admin_cors_origins: list[str] = ["http://localhost:3000"]
    storefront_cors_origins: list[str] = ["http://localhost:3100"]
    # The storefront caches catalogue reads; after an admin write or an order
    # the API calls this so the change shows at once. Empty disables it.
    storefront_revalidate_url: str = ""
    storefront_revalidate_secret: str = ""

    # Where a password-reset link points. Must be the public storefront origin,
    # not the API's — the link is opened by a person, not by this service.
    storefront_base_url: str = "http://localhost:3100"
    # The same, for staff resetting theirs.
    admin_base_url: str = "http://localhost:3000"

    # Hesabe. Leave any of these empty and online payment simply is not offered.
    # hesabe_base_url is https://api.hesabe.com, or https://sandbox.hesabe.com
    # with Hesabe's sandbox keys: never mix the two.
    hesabe_base_url: str = ""
    hesabe_merchant_code: str = ""
    hesabe_access_code: str = ""
    hesabe_secret_key: str = ""
    hesabe_iv_key: str = ""
    # Porter Express, the courier. Preferred: Porter's customer API, with the
    # account number and the API key from Porter's My Portal -> API settings.
    # The base is the live API; Porter's test system is
    # https://stage-api.porterex.com/api/CustomerShipment/. Through the API the
    # driver collects from the PORTER_PICKUP_* address below; the area is
    # Porter's name for it, e.g. "MUBARAK AL KABIR-SABAH AL SALEM".
    porter_api_base: str = "https://api.porterex.com/api/CustomerShipment/"
    porter_account_no: str = ""
    porter_api_key: str = ""
    porter_pickup_name: str = ""
    porter_pickup_contact: str = ""
    porter_pickup_phone: str = ""
    porter_pickup_address: str = ""
    porter_pickup_area: str = ""
    # Fallback while no API key is set: the Porter portal login (support@...),
    # base URL https://api.porterex.com. Leave both ways empty and sending is off.
    porter_base_url: str = ""
    porter_email: str = ""
    porter_password: str = ""
    # Porter calls /shop/v1/shipping/porter/webhook with this in x-api-key when a
    # parcel's status changes. Empty refuses every call; the half-hourly sync
    # keeps statuses current either way.
    porter_webhook_key: str = ""
    # This API as the public internet reaches it. Hesabe sends customers and
    # webhooks here, so unlike storefront_base_url it must be the API's origin.
    shop_api_public_url: str = "http://localhost:8000"

    # Mail. With no host, development writes messages to the log, and production
    # says plainly that password reset by email is not available.
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: str | None = None
    smtp_use_tls: bool = True
    mail_from: str = "no-reply@grc.local"
    mail_from_name: str = "GR8"

    password_reset_token_expire_minutes: int = 60


settings = Settings()
