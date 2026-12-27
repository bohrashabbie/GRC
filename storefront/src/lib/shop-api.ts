import type {
  Address,
  Banner,
  BannerPlacement,
  BrandDetail,
  BrandSummary,
  Cart,
  CategoryNode,
  City,
  Collection,
  LocaleCode,
  Menu,
  OrderDetail,
  OrderSummary,
  PaymentMethod,
  PlaceOrderInput,
  PlacedOrder,
  ProductCard,
  ProductDetail,
  ProductListResponse,
  Region,
  ReviewListResponse,
  ShippingMethod,
  StaticPage,
  StoreLocation,
  VariantStock,
} from "@/types/shop";
import type { CurrencyRate } from "@/lib/currency";
import type {
  AccountSummary,
  Customer,
  CustomerSession,
  RegisterInput,
} from "@/types/shop";
import {
  fixtureAddresses,
  fixtureBanners,
  fixtureBuildCart,
  fixtureCategory,
  fixtureCategoryPath,
  fixtureCategoryTree,
  fixtureCities,
  fixtureCollection,
  fixtureMenu,
  fixtureOrder,
  fixtureOrders,
  fixturePage,
  fixturePageSlugs,
  fixturePaymentMethods,
  fixtureProductDetail,
  fixtureProductList,
  fixtureProductSlugs,
  fixtureRegions,
  fixtureRelatedProducts,
  fixtureReviews,
  fixtureShippingMethods,
  fixtureStores,
  fixtureValidateCoupon,
  type ListQuery,
  type StoredLine,
} from "@/mocks/fixtures";

/**
 * The single boundary between the storefront and `/shop/v1`.
 *
 * While `USE_FIXTURES` is on, every function here short-circuits to
 * `src/mocks/`. No component imports a fixture directly, so switching the flag
 * off is the whole migration. See `src/mocks/README.md`.
 */

const USE_FIXTURES = process.env.NEXT_PUBLIC_USE_FIXTURES !== "false";
const USE_LIVE_CATALOG = process.env.NEXT_PUBLIC_USE_LIVE_CATALOG !== "false";
const ALLOW_CATALOG_FALLBACK = process.env.CATALOG_FALLBACK !== "false";
/** Overrides every per-call ISR window. 0 means read live on every request. */
const REVALIDATE_OVERRIDE = Number.isFinite(Number(process.env.CATALOG_REVALIDATE_SECONDS))
  ? Number(process.env.CATALOG_REVALIDATE_SECONDS)
  : null;
const BASE_URL =
  process.env.SHOP_API_URL ??
  process.env.NEXT_PUBLIC_SHOP_API_URL ??
  "http://localhost:8000/shop/v1";

/** Every cached catalogue read carries this tag. */
export const SHOP_CACHE_TAG = "shop";

export class ShopApiError extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly details: Record<string, unknown> | null = null,
    readonly status: number = 500,
  ) {
    super(message);
    this.name = "ShopApiError";
  }
}

interface FetchOptions {
  locale: LocaleCode;
  /** ISR window in seconds. Catalogue reads are cacheable; carts are not. */
  revalidate?: number | false;
  searchParams?: Record<string, string | number | undefined>;
  method?: "GET" | "POST" | "PATCH" | "DELETE";
  body?: unknown;
  /** Customer session token. Read from an httpOnly cookie by the caller — it
   *  never originates in browser JavaScript. */
  token?: string | null;
}

async function shopFetch<T>(path: string, options: FetchOptions): Promise<T> {
  const url = new URL(`${BASE_URL}${path}`);
  for (const [key, value] of Object.entries(options.searchParams ?? {})) {
    if (value !== undefined) url.searchParams.set(key, String(value));
  }

  // `CATALOG_REVALIDATE_SECONDS=0` makes every catalogue read live, which also
  // opts these routes out of static prerendering. Without it a product added in
  // the admin stays invisible until the ISR window expires or the image is
  // rebuilt — fine under traffic, wrong while the catalogue is being built.
  // Anything personal or mutating is never cached, whatever the caller asked:
  // a cached response to a signed-in request would be served to the next
  // visitor.
  const live =
    options.revalidate === false ||
    Boolean(options.token) ||
    (options.method ?? "GET") !== "GET" ||
    (REVALIDATE_OVERRIDE !== null && REVALIDATE_OVERRIDE <= 0);
  const window =
    REVALIDATE_OVERRIDE !== null ? REVALIDATE_OVERRIDE : options.revalidate || 300;

  const response = await fetch(url, {
    method: options.method ?? "GET",
    headers: {
      "Accept-Language": options.locale,
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...(options.token ? { Authorization: `Bearer ${options.token}` } : {}),
    },
    body: options.body ? JSON.stringify(options.body) : undefined,
    // Tagged so the API can clear every cached read at once after an admin
    // write or an order (see app/api/revalidate).
    next: live ? undefined : { revalidate: window, tags: [SHOP_CACHE_TAG] },
    cache: live ? "no-store" : undefined,
  });

  if (!response.ok) {
    // The backend normalises every error to {code, message, details}; if we
    // got something else, the request never reached the app layer.
    const body = await response.json().catch(() => null);
    throw new ShopApiError(
      body?.code ?? "upstream_error",
      body?.message ?? `Request to ${path} failed with ${response.status}`,
      body?.details ?? null,
      response.status,
    );
  }

  // 204: done, and nothing to read.
  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

async function liveCatalog<T>(request: () => Promise<T>, fixture: () => T): Promise<T> {
  if (!USE_LIVE_CATALOG) return fixture();
  try {
    return await request();
  } catch (error) {
    if (!USE_FIXTURES || !ALLOW_CATALOG_FALLBACK) throw error;
    if (error instanceof ShopApiError && error.status < 500 && error.status !== 404) throw error;
    return fixture();
  }
}

/* -------------------------------------------------------------------------- */
/* Catalogue                                                                  */
/* -------------------------------------------------------------------------- */

export async function getCategoryTree(locale: LocaleCode): Promise<CategoryNode[]> {
  return liveCatalog(
    () => shopFetch<CategoryNode[]>("/categories/tree", { locale, revalidate: 3600 }),
    () => fixtureCategoryTree(locale),
  );
}

export async function getCategory(slug: string, locale: LocaleCode): Promise<CategoryNode | null> {
  try {
    return await liveCatalog(
      () => shopFetch<CategoryNode>(`/categories/${slug}`, { locale, revalidate: 3600 }),
      () => fixtureCategory(slug, locale),
    );
  } catch (error) {
    if (error instanceof ShopApiError && error.status === 404) return null;
    throw error;
  }
}

/** Ancestor chain for breadcrumbs, root-first, excluding the node itself. */
export async function getCategoryPath(
  slug: string,
  locale: LocaleCode,
): Promise<CategoryNode[]> {
  return liveCatalog(
    () => shopFetch<CategoryNode[]>(`/categories/${slug}/path`, { locale, revalidate: 3600 }),
    () => fixtureCategoryPath(slug, locale),
  );
}

export async function getProductList(
  query: ListQuery,
  locale: LocaleCode,
): Promise<ProductListResponse> {
  return liveCatalog(
    () => shopFetch<ProductListResponse>("/products", {
      locale,
      revalidate: 300,
      searchParams: {
        category: query.category,
        collection: query.collection,
        brand: query.brand,
        q: query.q,
        colour: query.colour?.join(","),
        size: query.size?.join(","),
        season: query.season?.join(","),
        // Options beyond colour and size go over as their own code, which is
        // exactly what /shop/v1/products reads them back as.
        ...Object.fromEntries(
          Object.entries(query.options ?? {}).map(([code, values]) => [
            code,
            values.join(","),
          ]),
        ),
        min_price: query.minPrice,
        max_price: query.maxPrice,
        sort: query.sort,
        cursor: query.cursor ?? undefined,
      },
    }),
    () => fixtureProductList(query, locale),
  );
}

export async function getProduct(slug: string, locale: LocaleCode): Promise<ProductDetail | null> {
  try {
    return await liveCatalog(
      () => shopFetch<ProductDetail>(`/products/${slug}`, { locale, revalidate: 300 }),
      () => fixtureProductDetail(slug, locale),
    );
  } catch (error) {
    if (error instanceof ShopApiError && error.status === 404) return null;
    throw error;
  }
}

export async function getRelatedProducts(
  slug: string,
  locale: LocaleCode,
): Promise<ProductCard[]> {
  return liveCatalog(
    () => shopFetch<ProductCard[]>(`/products/${slug}/related`, { locale, revalidate: 600 }),
    () => fixtureRelatedProducts(slug, locale),
  );
}

export async function getReviews(
  slug: string,
  locale: LocaleCode,
  cursor: string | null = null,
): Promise<ReviewListResponse> {
  return liveCatalog(
    () => shopFetch<ReviewListResponse>(`/products/${slug}/reviews`, {
      locale,
      revalidate: 600,
      searchParams: { cursor: cursor ?? undefined },
    }),
    () => fixtureReviews(slug, locale, cursor),
  );
}

/* -------------------------------------------------------------------------- */
/* Merchandising                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Banners come from the admin. An empty array is a real answer — it means the
 * merchandiser has not published anything for this placement — so unlike the
 * menu below, there is no fixture fallback on success. Fixtures only cover the
 * case where the API itself is unreachable.
 */
export async function getBanners(
  placement: BannerPlacement,
  locale: LocaleCode,
): Promise<Banner[]> {
  try {
    return await shopFetch<Banner[]>("/banners", {
      locale,
      revalidate: 600,
      searchParams: { placement },
    });
  } catch (error) {
    if (!USE_FIXTURES || !ALLOW_CATALOG_FALLBACK) throw error;
    return fixtureBanners(placement, locale);
  }
}

/**
 * Brands with at least one product. Unlike the menu this is not structural —
 * a failure here should surface as an empty brand index, not take a page down,
 * so the caller decides what an empty list means.
 */
/**
 * Public settings only — the API filters on is_public, so nothing internal
 * (tax country, default rate) can reach the browser. Failure yields an empty
 * map: a missing CR number must not take the footer, and so every page, down.
 */
export async function getPublicSettings(
  locale: LocaleCode,
): Promise<Record<string, unknown>> {
  try {
    return await shopFetch<Record<string, unknown>>("/settings", {
      locale,
      revalidate: 3600,
    });
  } catch {
    return {};
  }
}

/**
 * The order total, in KWD, above which standard delivery is free.
 *
 * Read from the same `shipping.free_threshold` setting the API charges by, so
 * the banner, the cart and the checkout can never promise a different amount
 * from the one actually applied (they once said 200 while orders used 300).
 * Returned without trailing zeros ("25", "37.5"), ready for a sentence.
 */
export async function getFreeShippingThreshold(locale: LocaleCode): Promise<string> {
  const settings = await getPublicSettings(locale);
  const value = Number(settings["shipping.free_threshold"]);
  // Only when the API cannot be asked. Keep it equal to the API default.
  return Number.isFinite(value) && value > 0 ? String(value) : "25";
}

/**
 * Delivery wording staff write in Settings. Undefined when the API could not be
 * asked, so the caller falls back to its built-in line; empty when staff
 * cleared it on purpose, so the line is left out.
 */
export async function getDeliveryText(
  locale: LocaleCode,
): Promise<{ home?: string; returns?: string }> {
  const [settings, freeFrom] = await Promise.all([
    getPublicSettings(locale),
    getFreeShippingThreshold(locale),
  ]);
  const read = (key: string) => {
    const value = settings[`shipping.text.${key}_${locale}`];
    return typeof value === "string" ? value.trim().replaceAll("{free}", freeFrom) : undefined;
  };
  return { home: read("home"), returns: read("returns") };
}

/**
 * Display currencies with today's rate per 1 KWD. Failure yields KWD alone:
 * the site still works, it just cannot convert.
 */
export async function getCurrencies(locale: LocaleCode): Promise<CurrencyRate[]> {
  try {
    const data = await shopFetch<{ items: CurrencyRate[] }>("/currencies", {
      locale,
      revalidate: 3600,
    });
    return data.items.length ? data.items : [{ code: "KWD", rate: "1" }];
  } catch {
    return [{ code: "KWD", rate: "1" }];
  }
}

export async function getBrands(locale: LocaleCode): Promise<BrandSummary[]> {
  try {
    const data = await shopFetch<{ items: BrandSummary[] }>("/brands", {
      locale,
      revalidate: 600,
    });
    return data.items;
  } catch {
    return [];
  }
}

export async function getBrand(
  slug: string,
  locale: LocaleCode,
): Promise<BrandDetail | null> {
  try {
    return await shopFetch<BrandDetail>(`/brands/${slug}`, {
      locale,
      revalidate: 600,
    });
  } catch (error) {
    if (error instanceof ShopApiError && error.status === 404) return null;
    throw error;
  }
}

export async function getCollection(code: string, locale: LocaleCode): Promise<Collection> {
  return liveCatalog(
    () => shopFetch<Collection>(`/collections/${code}`, { locale, revalidate: 600 }),
    () => fixtureCollection(code, locale),
  );
}

/**
 * Navigation is structural: every page renders the header, so a missing menu
 * must not take the site down. A 404 here means the menu has not been created
 * in the admin yet, and the fixture stands in until it is.
 */
export async function getMenu(code: string, locale: LocaleCode): Promise<Menu> {
  try {
    return await shopFetch<Menu>(`/menus/${code}`, { locale, revalidate: 3600 });
  } catch (error) {
    const missing = error instanceof ShopApiError && error.status === 404;
    if (missing || (USE_FIXTURES && ALLOW_CATALOG_FALLBACK)) {
      return fixtureMenu(code, locale);
    }
    throw error;
  }
}

export async function getPage(slug: string, locale: LocaleCode): Promise<StaticPage | null> {
  try {
    return await shopFetch<StaticPage>(`/pages/${slug}`, { locale, revalidate: 3600 });
  } catch (error) {
    // A missing page is a real 404 for the route, not a reason to serve a
    // fixture that would put demo copy on a live site.
    if (error instanceof ShopApiError && error.status === 404) return null;
    if (!USE_FIXTURES || !ALLOW_CATALOG_FALLBACK) throw error;
    return fixturePage(slug, locale);
  }
}

/**
 * Slugs for `generateStaticParams`. The real endpoint is a lightweight index
 * used only at build time, never on a request path.
 */
export async function getPageSlugs(): Promise<string[]> {
  try {
    return await shopFetch<string[]>("/pages/slugs", { locale: "ar", revalidate: 3600 });
  } catch {
    // Build-time only: an unreachable API must not fail the build.
    if (!USE_FIXTURES || !ALLOW_CATALOG_FALLBACK) return [];
    return fixturePageSlugs();
  }
}

export async function getProductSlugs(): Promise<string[]> {
  return liveCatalog(
    () => shopFetch<string[]>("/products/slugs", { locale: "ar", revalidate: 3600 }),
    () => fixtureProductSlugs(),
  );
}

export interface ContactInput {
  name: string;
  email: string;
  phone: string | null;
  subject: string | null;
  message: string;
}

export async function sendContactMessage(
  input: ContactInput,
  locale: LocaleCode,
): Promise<void> {
  // No fixture branch: with the backend down the form should say so rather
  // than pretend a message was delivered.
  await shopFetch<{ id: string }>("/contact", {
    locale,
    revalidate: false,
    method: "POST",
    body: input,
  });
}

export async function getStores(locale: LocaleCode): Promise<StoreLocation[]> {
  return liveCatalog(
    () => shopFetch<StoreLocation[]>("/stores", { locale, revalidate: 3600 }),
    () => fixtureStores(locale),
  );
}

/* -------------------------------------------------------------------------- */
/* Checkout reference data                                                    */
/* -------------------------------------------------------------------------- */

export async function getRegions(locale: LocaleCode): Promise<Region[]> {
  return liveCatalog(
    () => shopFetch<Region[]>("/regions", { locale, revalidate: 3600 }),
    () => fixtureRegions(locale),
  );
}

/**
 * Areas, from the same source as the governorates above.
 *
 * This used to short-circuit to fixtures whenever USE_FIXTURES was on, while
 * getRegions read live — so the governorate ids were database rows and the area
 * ids were fixture slugs, nothing ever matched, and the area dropdown was
 * permanently empty. Both now go through liveCatalog against one vocabulary.
 */
export async function getCities(locale: LocaleCode, regionId?: string): Promise<City[]> {
  return liveCatalog(
    () =>
      shopFetch<City[]>("/cities", {
        locale,
        revalidate: 3600,
        searchParams: { region_id: regionId },
      }),
    () => fixtureCities(locale, regionId),
  );
}

export async function getShippingMethods(locale: LocaleCode): Promise<ShippingMethod[]> {
  // Always the API's list: prices are staff-set in Settings, and only the
  // API reads them. The fixture is a fallback for an API that cannot be asked.
  try {
    return await shopFetch<ShippingMethod[]>("/shipping-methods", { locale, revalidate: 600 });
  } catch {
    return fixtureShippingMethods(locale, await getFreeShippingThreshold(locale));
  }
}

export async function getPaymentMethods(locale: LocaleCode): Promise<PaymentMethod[]> {
  // Always the API's list: it knows whether the gateway is configured, so a
  // method can never be offered here that the checkout would then refuse.
  try {
    return await shopFetch<PaymentMethod[]>("/payment-methods", { locale, revalidate: 600 });
  } catch {
    return fixturePaymentMethods();
  }
}

/* -------------------------------------------------------------------------- */
/* Cart                                                                       */
/* -------------------------------------------------------------------------- */

/**
 * The real endpoint takes a cart id from a cookie and returns the server's
 * view. The fixture path rebuilds it from ids the browser persisted — but the
 * arithmetic still happens outside any component, in `mocks/cart-engine.ts`.
 *
 * The *products* behind those ids are fetched live whenever the catalogue is
 * live, even though the totals are still computed by the stand-in engine.
 * Pricing a live catalogue against fixture products would find no match for a
 * real variant and quietly drop the line, which is how a cart ends up empty
 * one click after something was added to it.
 */
export async function getCart(
  stored: StoredLine[],
  locale: LocaleCode,
  couponCode: string | null = null,
  /** The method chosen at checkout; until then the cart assumes standard. */
  shippingMethodId: string | null = null,
  /** What the API quoted for this code, in KWD. */
  couponDiscount: string | null = null,
): Promise<Cart> {
  if (!USE_FIXTURES) return shopFetch<Cart>("/cart", { locale, revalidate: false });

  const slugs = [...new Set(stored.map((line) => line.productSlug))];
  const resolved = await Promise.all(slugs.map((slug) => getProduct(slug, locale)));
  const bySlug = new Map(slugs.map((slug, index) => [slug, resolved[index]]));

  // The discount comes from the API's own quote, so the cart never prices a
  // coupon differently from the checkout that redeems it.
  // Priced the way the API will charge: the chosen method's staff-set rate,
  // and only standard delivery ever becomes free past the threshold.
  const [methods, freeShippingFrom] = await Promise.all([
    getShippingMethods(locale),
    getFreeShippingThreshold(locale),
  ]);
  const chosen =
    methods.find((method) => method.id === shippingMethodId) ??
    methods.find((method) => method.id === "standard") ??
    methods[0];

  return fixtureBuildCart(
    stored,
    locale,
    couponCode,
    chosen ? { price: chosen.price, freeEligible: chosen.id === "standard" } : null,
    (slug) => bySlug.get(slug) ?? null,
    couponDiscount,
    freeShippingFrom,
  );
}

/**
 * Advisory check for the cart's coupon box.
 *
 * The subtotal goes with it because a code can carry a minimum spend, so
 * whether it applies is not a property of the code alone. This is not binding:
 * checkout re-validates and redeems inside the order's own transaction, so a
 * code exhausted between here and there still fails at the till.
 */
/** The footer's "Join the list" box. Signing up twice is not an error. */
export async function subscribeNewsletter(
  email: string,
  locale: LocaleCode,
): Promise<boolean> {
  try {
    await shopFetch("/newsletter", {
      locale,
      revalidate: false,
      method: "POST",
      body: { email },
    });
    return true;
  } catch {
    return false;
  }
}

export type CouponCheck =
  | { ok: true; code: string; discount: string }
  | { ok: false; message: string | null };

export async function validateCoupon(
  code: string,
  locale: LocaleCode,
  subtotal: string,
): Promise<CouponCheck> {
  // Coupons are read live even while the cart's arithmetic is still local:
  // the codes live in the admin, and a fixture list of two invented codes
  // rejected every real one staff created.
  if (!USE_LIVE_CATALOG) {
    return fixtureValidateCoupon(code)
      ? { ok: true, code: code.trim().toUpperCase(), discount: "0.000" }
      : { ok: false, message: null };
  }
  try {
    const quote = await shopFetch<{ code: string; discount_total: string }>(
      "/cart/coupon",
      { locale, revalidate: false, method: "POST", body: { code, subtotal } },
    );
    return { ok: true, code: quote.code, discount: quote.discount_total };
  } catch (error) {
    // The API says why — expired, below the minimum, all used up. That is far
    // more use to a shopper than "isn't valid".
    const message = error instanceof ShopApiError ? error.message : null;
    return { ok: false, message };
  }
}

/* -------------------------------------------------------------------------- */
/* Checkout                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Live stock for the ids the browser is holding.
 *
 * Advisory: it lets the cart correct itself before the shopper commits. The
 * check that actually prevents an oversell is the conditional decrement inside
 * `placeOrder`, which runs in the same transaction as the order insert.
 */
export async function getVariantStock(
  variantIds: number[],
  locale: LocaleCode,
): Promise<VariantStock[]> {
  if (variantIds.length === 0) return [];
  return shopFetch<VariantStock[]>("/stock/check", {
    locale,
    revalidate: false,
    method: "POST",
    body: { variant_ids: variantIds },
  });
}

/**
 * Places the order. Never cached, never retried automatically — a retry after
 * an ambiguous failure could double-charge and double-decrement.
 *
 * Throws ShopApiError with code `insufficient_stock` and a populated `details`
 * when a line cannot be filled; no order is created in that case.
 */
export async function placeOrder(
  input: PlaceOrderInput,
  token: string | null,
  locale: LocaleCode,
): Promise<PlacedOrder> {
  return shopFetch<PlacedOrder>("/checkout", {
    locale,
    revalidate: false,
    method: "POST",
    body: input,
    token,
  });
}

/* -------------------------------------------------------------------------- */
/* Customer accounts and wishlist                                             */
/* -------------------------------------------------------------------------- */

/**
 * These four are the only calls that carry a credential, and none of them is
 * ever cached — `revalidate: false` on every one, because a wishlist shared
 * between two shoppers via the ISR cache would be a data leak, not a stale
 * page.
 */

export async function registerCustomer(
  input: RegisterInput,
  locale: LocaleCode,
): Promise<CustomerSession> {
  return shopFetch<CustomerSession>("/account/register", {
    locale,
    revalidate: false,
    method: "POST",
    body: input,
  });
}

export async function loginCustomer(
  email: string,
  password: string,
  locale: LocaleCode,
): Promise<CustomerSession> {
  return shopFetch<CustomerSession>("/account/login", {
    locale,
    revalidate: false,
    method: "POST",
    body: { email, password },
  });
}

export async function fetchCustomer(
  token: string,
  locale: LocaleCode,
): Promise<Customer> {
  return shopFetch<Customer>("/account/me", { locale, revalidate: false, token });
}

export async function fetchWishlist(
  token: string,
  locale: LocaleCode,
): Promise<{ product_ids: number[] }> {
  return shopFetch<{ product_ids: number[] }>("/wishlist", {
    locale,
    revalidate: false,
    token,
  });
}

export async function saveToWishlist(
  productId: string,
  token: string,
  locale: LocaleCode,
): Promise<{ product_ids: number[] }> {
  return shopFetch<{ product_ids: number[] }>(`/wishlist/${productId}`, {
    locale,
    revalidate: false,
    method: "POST",
    body: {},
    token,
  });
}

export async function removeFromWishlist(
  productId: string,
  token: string,
  locale: LocaleCode,
): Promise<{ product_ids: number[] }> {
  return shopFetch<{ product_ids: number[] }>(`/wishlist/${productId}`, {
    locale,
    revalidate: false,
    method: "DELETE",
    token,
  });
}

export async function updateProfile(
  input: { first_name?: string; last_name?: string; email?: string; phone?: string | null },
  token: string,
  locale: LocaleCode,
): Promise<Customer> {
  return shopFetch<Customer>("/account/profile", {
    locale,
    revalidate: false,
    method: "PATCH",
    body: input,
    token,
  });
}

export async function changePassword(
  currentPassword: string,
  newPassword: string,
  token: string,
  locale: LocaleCode,
): Promise<void> {
  await shopFetch<unknown>("/account/password", {
    locale,
    revalidate: false,
    method: "POST",
    body: { current_password: currentPassword, new_password: newPassword },
    token,
  });
}

/** Asks for a reset email. Answers the same whether or not the account exists. */
export async function requestPasswordReset(email: string, locale: LocaleCode): Promise<void> {
  await shopFetch<unknown>("/account/forgot-password", {
    locale,
    revalidate: false,
    method: "POST",
    body: { email },
  });
}

export async function resetPassword(
  token: string,
  newPassword: string,
  locale: LocaleCode,
): Promise<void> {
  await shopFetch<unknown>("/account/reset-password", {
    locale,
    revalidate: false,
    method: "POST",
    body: { token, new_password: newPassword },
  });
}

export async function fetchAccountOrders(
  token: string,
  locale: LocaleCode,
): Promise<OrderSummary[]> {
  return shopFetch<OrderSummary[]>("/account/orders", {
    locale,
    revalidate: false,
    token,
  });
}

export async function fetchAccountOrder(
  orderNumber: string,
  token: string,
  locale: LocaleCode,
): Promise<OrderDetail> {
  return shopFetch<OrderDetail>(`/account/orders/${orderNumber}`, {
    locale,
    revalidate: false,
    token,
  });
}

export async function fetchAccountAddresses(
  token: string,
  locale: LocaleCode,
): Promise<Address[]> {
  return shopFetch<Address[]>("/account/addresses", {
    locale,
    revalidate: false,
    token,
  });
}

export async function fetchAccountSummary(
  token: string,
  locale: LocaleCode,
): Promise<AccountSummary> {
  return shopFetch<AccountSummary>("/account/summary", {
    locale,
    revalidate: false,
    token,
  });
}

/* -------------------------------------------------------------------------- */
/* Account                                                                    */
/* -------------------------------------------------------------------------- */

export async function getOrders(locale: LocaleCode): Promise<OrderSummary[]> {
  if (USE_FIXTURES) return fixtureOrders(locale);
  return shopFetch<OrderSummary[]>("/account/orders", { locale, revalidate: false });
}

export async function getOrder(
  orderNumber: string,
  locale: LocaleCode,
): Promise<OrderDetail | null> {
  if (USE_FIXTURES) return fixtureOrder(orderNumber, locale);
  return shopFetch<OrderDetail>(`/account/orders/${orderNumber}`, {
    locale,
    revalidate: false,
  });
}

export async function getAddresses(locale: LocaleCode): Promise<Address[]> {
  if (USE_FIXTURES) return fixtureAddresses(locale);
  return shopFetch<Address[]>("/account/addresses", { locale, revalidate: false });
}

export type { ListQuery, StoredLine };
