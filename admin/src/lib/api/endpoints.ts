import { api, apiUpload } from "./client"
import type {
  PorterPreview,
  PorterSendIn,
  PorterShipment,
  AnalyticsRange,
  AuditListParams,
  AuditLogOut,
  BrandCreate,
  BrandOut,
  BrandUpdate,
  CategoryCreate,
  CategoryOut,
  CategoryTreeNode,
  CategoryUpdate,
  CurrentUserOut,
  CursorPage,
  DeletionResult,
  ContactMessageOut,
  ContactMessageUpdate,
  CustomerAddressCreate,
  CustomerAddressOut,
  CustomerAddressUpdate,
  CustomerOut,
  CustomerSegment,
  SubscriberOut,
  CustomerUpdate,
  GenerateVariantsRequest,
  GoodsReceiptCreate,
  GoodsReceiptOut,
  LocationCreate,
  LocationOut,
  LocationUpdate,
  LowStockItemOut,
  MediaOut,
  CategoryTypeCreate,
  CategoryTypeOut,
  CategoryTypeUpdate,
  LocationTypeCreate,
  LocationTypeOut,
  LocationTypeUpdate,
  OptionCreate,
  ProductTypeCreate,
  ProductTypeOut,
  ProductTypeUpdate,
  OptionOut,
  OptionUpdate,
  OptionValueCreate,
  OptionValueOut,
  OptionValueUpdate,
  OrderListParams,
  OrderNoteIn,
  OrderNoteOut,
  OrderOut,
  OrderStatusUpdate,
  PaymentRefundOut,
  PermissionOut,
  ProductCreate,
  ProductListParams,
  ProductMediaAttach,
  ProductMediaItemOut,
  ProductMediaOut,
  ProductOut,
  ProductStockUpdate,
  ProductUpdate,
  PurchaseOrderCreate,
  PurchaseOrderOut,
  RefundRequest,
  RoleCreate,
  RoleDetailOut,
  SettingOut,
  SettingUpdate,
  StatusBreakdownOut,
  SummaryOut,
  SupplierCreate,
  SupplierOut,
  SupplierUpdate,
  TimeseriesOut,
  TopProductOut,
  UserCreate,
  UserListParams,
  UserOut,
  UserRoleAssignIn,
  UserRoleAssignmentOut,
  UserUpdate,
  VariantOut,
  VariantPriceUpdate,
  VariantUpdate,
  BannerOut,
  BannerCreate,
  BannerUpdate,
  MenuOut,
  MenuUpdate,
  MenuItemOut,
  MenuItemCreate,
  MenuItemUpdate,
  PageOut,
  CouponCreate,
  CouponOut,
  CouponUpdate,
  PageCreate,
  PageUpdate,
} from "./types"

/**
 * One thin typed function per backend route. No caching, no react-query here —
 * hooks compose these. Paths are relative to NEXT_PUBLIC_API_BASE_URL (/api/v1).
 */

/* -------------------------------------------------------------------------- */
/* Auth                                                                        */
/* -------------------------------------------------------------------------- */

export const authApi = {
  /**
   * NOTE: the backend has no GET /auth/me — the current-user endpoint lives at
   * GET /users/me and returns roles + flattened permission keys.
   */
  me: () => api.get<CurrentUserOut>("/users/me"),
}

/* -------------------------------------------------------------------------- */
/* Users                                                                       */
/* -------------------------------------------------------------------------- */

export const usersApi = {
  list: (params: UserListParams = {}, signal?: AbortSignal) =>
    api.get<CursorPage<UserOut>>("/users", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        is_active: params.is_active ?? undefined,
      },
      signal,
    }),

  get: (userId: number, signal?: AbortSignal) =>
    api.get<UserOut>(`/users/${userId}`, { signal }),

  create: (payload: UserCreate) => api.post<UserOut>("/users", payload),

  update: (userId: number, payload: UserUpdate) =>
    api.patch<UserOut>(`/users/${userId}`, payload),

  /** Soft-deactivate. The backend never hard-deletes a user (CLAUDE.md rule 4). */
  deactivate: (userId: number) => api.del(`/users/${userId}`),

  listRoles: (userId: number, signal?: AbortSignal) =>
    api.get<UserRoleAssignmentOut[]>(`/users/${userId}/roles`, { signal }),

  assignRole: (userId: number, payload: UserRoleAssignIn) =>
    api.post<UserRoleAssignmentOut>(`/users/${userId}/roles`, payload),

  revokeRole: (userId: number, userRoleId: number) =>
    api.del(`/users/${userId}/roles/${userRoleId}`),
}

/* -------------------------------------------------------------------------- */
/* Roles                                                                       */
/* -------------------------------------------------------------------------- */

export const rolesApi = {
  /** Returns full detail including permission_keys — no per-role fetch needed. */
  list: (signal?: AbortSignal) =>
    api.get<RoleDetailOut[]>("/roles", { signal }),

  get: (roleId: number, signal?: AbortSignal) =>
    api.get<RoleDetailOut>(`/roles/${roleId}`, { signal }),

  /** The full catalog of permission keys, grouped. */
  permissions: (signal?: AbortSignal) =>
    api.get<PermissionOut[]>("/roles/permissions", { signal }),

  /** Replaces the role's permission set wholesale. */
  setPermissions: (roleId: number, permissionKeys: string[]) =>
    api.patch<RoleDetailOut>(`/roles/${roleId}/permissions`, {
      permission_keys: permissionKeys,
    }),

  create: (payload: RoleCreate) => api.post<RoleDetailOut>("/roles", payload),
}

/* -------------------------------------------------------------------------- */
/* Catalog — brands                                                            */
/* -------------------------------------------------------------------------- */

export const brandsApi = {
  list: (
    params: { cursor?: string | null; limit?: number; is_active?: boolean | null } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<BrandOut>>("/brands", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        is_active: params.is_active ?? undefined,
      },
      signal,
    }),
  get: (brandId: number, signal?: AbortSignal) =>
    api.get<BrandOut>(`/brands/${brandId}`, { signal }),
  create: (payload: BrandCreate) => api.post<BrandOut>("/brands", payload),
  update: (brandId: number, payload: BrandUpdate) =>
    api.patch<BrandOut>(`/brands/${brandId}`, payload),
  /** Removes the brand, or deactivates it when products still use it. */
  delete: (brandId: number) => api.del<DeletionResult>(`/brands/${brandId}`),
}

/* -------------------------------------------------------------------------- */
/* Catalog — categories                                                        */
/* -------------------------------------------------------------------------- */

export const categoriesApi = {
  list: (
    params: {
      cursor?: string | null
      limit?: number
      dimension?: string | null
      is_active?: boolean | null
    } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<CategoryOut>>("/categories", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        dimension: params.dimension ?? undefined,
        is_active: params.is_active ?? undefined,
      },
      signal,
    }),
  tree: (dimension?: string | null, signal?: AbortSignal) =>
    api.get<CategoryTreeNode[]>("/categories/tree", {
      query: { dimension: dimension ?? undefined },
      signal,
    }),
  get: (categoryId: number, signal?: AbortSignal) =>
    api.get<CategoryOut>(`/categories/${categoryId}`, { signal }),
  create: (payload: CategoryCreate) =>
    api.post<CategoryOut>("/categories", payload),
  update: (categoryId: number, payload: CategoryUpdate) =>
    api.patch<CategoryOut>(`/categories/${categoryId}`, payload),
  /** Removes the category, or deactivates it when it still has products or
   * sub-categories. */
  delete: (categoryId: number) =>
    api.del<DeletionResult>(`/categories/${categoryId}`),
}

/* -------------------------------------------------------------------------- */
/* Catalog — options & option values                                           */
/* -------------------------------------------------------------------------- */

export const locationTypesApi = {
  /** Not paginated: a short vocabulary the location form needs all of. */
  list: (params: { is_active?: boolean | null } = {}, signal?: AbortSignal) =>
    api.get<LocationTypeOut[]>("/location-types", {
      query: { is_active: params.is_active ?? undefined },
      signal,
    }),
  create: (payload: LocationTypeCreate) =>
    api.post<LocationTypeOut>("/location-types", payload),
  update: (locationTypeId: number, payload: LocationTypeUpdate) =>
    api.patch<LocationTypeOut>(`/location-types/${locationTypeId}`, payload),
  /** Refused while places still carry the type. */
  delete: (locationTypeId: number) =>
    api.del<DeletionResult>(`/location-types/${locationTypeId}`),
}

export const categoryTypesApi = {
  /** Not paginated: a short vocabulary the categories page needs all of. */
  list: (params: { is_active?: boolean | null } = {}, signal?: AbortSignal) =>
    api.get<CategoryTypeOut[]>("/category-types", {
      query: { is_active: params.is_active ?? undefined },
      signal,
    }),
  create: (payload: CategoryTypeCreate) =>
    api.post<CategoryTypeOut>("/category-types", payload),
  update: (categoryTypeId: number, payload: CategoryTypeUpdate) =>
    api.patch<CategoryTypeOut>(`/category-types/${categoryTypeId}`, payload),
  /** Refused while categories are still filed under it. */
  delete: (categoryTypeId: number) =>
    api.del<DeletionResult>(`/category-types/${categoryTypeId}`),
}

export const productTypesApi = {
  /** Not paginated: a short vocabulary the product form needs all of. */
  list: (params: { is_active?: boolean | null } = {}, signal?: AbortSignal) =>
    api.get<ProductTypeOut[]>("/product-types", {
      query: { is_active: params.is_active ?? undefined },
      signal,
    }),
  create: (payload: ProductTypeCreate) =>
    api.post<ProductTypeOut>("/product-types", payload),
  update: (productTypeId: number, payload: ProductTypeUpdate) =>
    api.patch<ProductTypeOut>(`/product-types/${productTypeId}`, payload),
  /** Refused while products still carry the type; the error says how many. */
  delete: (productTypeId: number) =>
    api.del<DeletionResult>(`/product-types/${productTypeId}`),
}

export const optionsApi = {
  list: (
    params: { cursor?: string | null; limit?: number } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<OptionOut>>("/options", {
      query: { cursor: params.cursor ?? undefined, limit: params.limit },
      signal,
    }),
  get: (optionId: number, signal?: AbortSignal) =>
    api.get<OptionOut>(`/options/${optionId}`, { signal }),
  create: (payload: OptionCreate) => api.post<OptionOut>("/options", payload),
  update: (optionId: number, payload: OptionUpdate) =>
    api.patch<OptionOut>(`/options/${optionId}`, payload),
  /** Only retired options can go. Colour and Size are built in, and an option
   * whose values are still on a variant is rejected outright — options have no
   * inactive flag to fall back to. */
  delete: (optionId: number) => api.del<DeletionResult>(`/options/${optionId}`),
}

export const optionValuesApi = {
  list: (
    params: { option_id?: number | null; cursor?: string | null; limit?: number } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<OptionValueOut>>("/option-values", {
      query: {
        option_id: params.option_id ?? undefined,
        cursor: params.cursor ?? undefined,
        limit: params.limit,
      },
      signal,
    }),
  get: (valueId: number, signal?: AbortSignal) =>
    api.get<OptionValueOut>(`/option-values/${valueId}`, { signal }),
  create: (payload: OptionValueCreate) =>
    api.post<OptionValueOut>("/option-values", payload),
  update: (valueId: number, payload: OptionValueUpdate) =>
    api.patch<OptionValueOut>(`/option-values/${valueId}`, payload),
  /** Removes the value, or retires it when variants or per-colour product
   * images still use it. */
  delete: (valueId: number) =>
    api.del<DeletionResult>(`/option-values/${valueId}`),
}

/* -------------------------------------------------------------------------- */
/* Catalog — media                                                             */
/* -------------------------------------------------------------------------- */

export const mediaApi = {
  get: (mediaId: number, signal?: AbortSignal) =>
    api.get<MediaOut>(`/media/${mediaId}`, { signal }),
  upload: (file: File) => {
    const formData = new FormData()
    formData.append("file", file)
    return apiUpload<MediaOut>("/media/upload", formData)
  },
  attach: (mediaId: number, payload: ProductMediaAttach) =>
    api.post<ProductMediaOut>(`/media/${mediaId}/attach`, payload),
}

/* -------------------------------------------------------------------------- */
/* Products & variants                                                         */
/* -------------------------------------------------------------------------- */

export const productsApi = {
  list: (params: ProductListParams = {}, signal?: AbortSignal) =>
    api.get<CursorPage<ProductOut>>("/products", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        q: params.q ?? undefined,
        status: params.status ?? undefined,
        brand_id: params.brand_id ?? undefined,
        product_type: params.product_type ?? undefined,
        is_featured: params.is_featured ?? undefined,
        is_best_seller: params.is_best_seller ?? undefined,
        is_on_offer: params.is_on_offer ?? undefined,
      },
      signal,
    }),
  get: (productId: number, signal?: AbortSignal) =>
    api.get<ProductOut>(`/products/${productId}`, { signal }),
  create: (payload: ProductCreate) => api.post<ProductOut>("/products", payload),
  update: (productId: number, payload: ProductUpdate) =>
    api.patch<ProductOut>(`/products/${productId}`, payload),
  /** Soft-delete: archives the product and preserves order history. */
  delete: (productId: number) => api.del(`/products/${productId}`),
  setStatus: (productId: number, status: string) =>
    api.patch<ProductOut>(`/products/${productId}/status`, { status }),
  /** Saves the whole stock column in one transaction. Needs stock.adjust. */
  setStock: (productId: number, payload: ProductStockUpdate) =>
    api.patch<ProductOut>(`/products/${productId}/stock`, payload),
  listVariants: (productId: number, signal?: AbortSignal) =>
    api.get<VariantOut[]>(`/products/${productId}/variants`, { signal }),
  /** The product's gallery, primary first, with each file inlined. */
  detachMedia: (productId: number, productMediaId: number) =>
    api.del(`/products/${productId}/media/${productMediaId}`),
  setPrimaryMedia: (productId: number, productMediaId: number) =>
    api.post<void>(`/products/${productId}/media/${productMediaId}/primary`),
  /** Must list every image on the product, in the wanted order. */
  reorderMedia: (productId: number, orderedIds: number[]) =>
    api.post<void>(`/products/${productId}/media/reorder`, {
      ordered_ids: orderedIds,
    }),
  listMedia: (productId: number, signal?: AbortSignal) =>
    api.get<ProductMediaItemOut[]>(`/products/${productId}/media`, { signal }),
  /** Combinations are explicit; >300 for one product is rejected by the API. */
  generateVariants: (productId: number, payload: GenerateVariantsRequest) =>
    api.post<VariantOut[]>(`/products/${productId}/variants/generate`, payload),
}

export const variantsApi = {
  get: (variantId: number, signal?: AbortSignal) =>
    api.get<VariantOut>(`/variants/${variantId}`, { signal }),
  update: (variantId: number, payload: VariantUpdate) =>
    api.patch<VariantOut>(`/variants/${variantId}`, payload),
  /** Separate endpoint because price edits need variant.price_edit. */
  updatePrice: (variantId: number, payload: VariantPriceUpdate) =>
    api.patch<VariantOut>(`/variants/${variantId}/price`, payload),
  /** Removes the variant, or discontinues it when order or stock history
   *  refers to it. Refuses if it is the product's last live variant. */
  delete: (variantId: number) =>
    api.del<DeletionResult>(`/variants/${variantId}`),
  /** Undoes a discontinue. */
  reactivate: (variantId: number) =>
    api.post<VariantOut>(`/variants/${variantId}/reactivate`),
}

/* -------------------------------------------------------------------------- */
/* Locations                                                                   */
/* -------------------------------------------------------------------------- */
/* Stock is set per variant on the product form (productsApi.setStock). There is
   no per-location adjustment, transfer or count surface; locations remain only
   because role scoping and purchasing reference them. */

export const locationsApi = {
  list: (
    params: {
      cursor?: string | null
      limit?: number
      type?: string | null
      is_active?: boolean | null
    } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<LocationOut>>("/locations", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit ?? 100,
        type: params.type ?? undefined,
        is_active: params.is_active ?? undefined,
      },
      signal,
    }),
  get: (locationId: number, signal?: AbortSignal) =>
    api.get<LocationOut>(`/locations/${locationId}`, { signal }),
  create: (payload: LocationCreate) =>
    api.post<LocationOut>("/locations", payload),
  update: (locationId: number, payload: LocationUpdate) =>
    api.patch<LocationOut>(`/locations/${locationId}`, payload),
  /** Removes the location, or deactivates it when stock history, paperwork or
   * staff scoping still points at it. */
  delete: (locationId: number) =>
    api.del<DeletionResult>(`/locations/${locationId}`),
}

/* -------------------------------------------------------------------------- */
/* Purchasing                                                                  */
/* -------------------------------------------------------------------------- */

export const suppliersApi = {
  list: (
    params: { cursor?: string | null; limit?: number; is_active?: boolean | null } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<SupplierOut>>("/suppliers", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        is_active: params.is_active ?? undefined,
      },
      signal,
    }),
  get: (supplierId: number, signal?: AbortSignal) =>
    api.get<SupplierOut>(`/suppliers/${supplierId}`, { signal }),
  create: (payload: SupplierCreate) =>
    api.post<SupplierOut>("/suppliers", payload),
  update: (supplierId: number, payload: SupplierUpdate) =>
    api.patch<SupplierOut>(`/suppliers/${supplierId}`, payload),
  /** Removes the supplier, or deactivates it when purchase orders still
   * reference it. */
  delete: (supplierId: number) =>
    api.del<DeletionResult>(`/suppliers/${supplierId}`),
}

export const purchaseOrdersApi = {
  list: (
    params: {
      cursor?: string | null
      limit?: number
      supplier_id?: number | null
      status?: string | null
      q?: string | null
    } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<PurchaseOrderOut>>("/purchase-orders", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        supplier_id: params.supplier_id ?? undefined,
        status: params.status ?? undefined,
        q: params.q ?? undefined,
      },
      signal,
    }),
  get: (poId: number, signal?: AbortSignal) =>
    api.get<PurchaseOrderOut>(`/purchase-orders/${poId}`, { signal }),
  create: (payload: PurchaseOrderCreate) =>
    api.post<PurchaseOrderOut>("/purchase-orders", payload),
  approve: (poId: number) =>
    api.post<PurchaseOrderOut>(`/purchase-orders/${poId}/approve`),
  send: (poId: number) =>
    api.post<PurchaseOrderOut>(`/purchase-orders/${poId}/send`),
  cancel: (poId: number) =>
    api.post<PurchaseOrderOut>(`/purchase-orders/${poId}/cancel`),
}

export const goodsReceiptsApi = {
  list: (
    params: {
      cursor?: string | null
      limit?: number
      purchase_order_id?: number | null
      location_id?: number | null
    } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<GoodsReceiptOut>>("/goods-receipts", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        purchase_order_id: params.purchase_order_id ?? undefined,
        location_id: params.location_id ?? undefined,
      },
      signal,
    }),
  get: (receiptId: number, signal?: AbortSignal) =>
    api.get<GoodsReceiptOut>(`/goods-receipts/${receiptId}`, { signal }),
  create: (payload: GoodsReceiptCreate) =>
    api.post<GoodsReceiptOut>("/goods-receipts", payload),
}

/* -------------------------------------------------------------------------- */
/* Orders                                                                      */
/* -------------------------------------------------------------------------- */

export const ordersApi = {
  list: (params: OrderListParams = {}, signal?: AbortSignal) =>
    api.get<CursorPage<OrderOut>>("/orders", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        status: params.status ?? undefined,
        payment_status: params.payment_status ?? undefined,
        fulfilment_status: params.fulfilment_status ?? undefined,
        customer_id: params.customer_id ?? undefined,
      },
      signal,
    }),
  get: (orderId: number, signal?: AbortSignal) =>
    api.get<OrderOut>(`/orders/${orderId}`, { signal }),
  updateStatus: (orderId: number, payload: OrderStatusUpdate) =>
    api.patch<OrderOut>(`/orders/${orderId}/status`, payload),
  addNote: (orderId: number, payload: OrderNoteIn) =>
    api.post<OrderNoteOut>(`/orders/${orderId}/notes`, payload),
  refund: (orderId: number, payload: RefundRequest) =>
    api.post<PaymentRefundOut>(`/orders/${orderId}/refund`, payload),
}

/** Porter Express, the courier: send an order and follow its delivery. */
export const shippingApi = {
  preview: (orderId: number, signal?: AbortSignal) =>
    api.get<PorterPreview>(`/orders/${orderId}/porter`, { signal }),
  send: (orderId: number, payload: PorterSendIn) =>
    api.post<PorterShipment>(`/orders/${orderId}/porter`, payload),
  refresh: (orderId: number) =>
    api.post<{ shipment: PorterShipment | null }>(`/orders/${orderId}/porter/refresh`),
  /** A PDF link through Porter's API, or printable HTML through the website login. */
  label: (orderId: number) => api.get<{ html?: string; url?: string }>(`/orders/${orderId}/porter/label`),
  cancel: (orderId: number) =>
    api.post<{ shipment: PorterShipment | null }>(`/orders/${orderId}/porter/cancel`),
}

/* -------------------------------------------------------------------------- */
/* Customers                                                                   */
/* -------------------------------------------------------------------------- */

export const newsletterApi = {
  list: (
    params: { cursor?: string | null; limit?: number; subscribed?: boolean | null } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<SubscriberOut>>("/newsletter-subscribers", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        subscribed: params.subscribed ?? undefined,
      },
      signal,
    }),
  /** Opts the address out. The row stays, so an import cannot re-add it. */
  unsubscribe: (subscriberId: number) =>
    api.del<SubscriberOut>(`/newsletter-subscribers/${subscriberId}`),
}

export const customersApi = {
  list: (
    params: {
      cursor?: string | null
      limit?: number
      is_active?: boolean | null
      q?: string | null
      segment?: CustomerSegment | null
    } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<CustomerOut>>("/customers", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        is_active: params.is_active ?? undefined,
        q: params.q ?? undefined,
        segment: params.segment ?? undefined,
      },
      signal,
    }),
  get: (customerId: number, signal?: AbortSignal) =>
    api.get<CustomerOut>(`/customers/${customerId}`, { signal }),
  update: (customerId: number, payload: CustomerUpdate) =>
    api.patch<CustomerOut>(`/customers/${customerId}`, payload),
  listAddresses: (customerId: number, signal?: AbortSignal) =>
    api.get<CustomerAddressOut[]>(`/customers/${customerId}/addresses`, { signal }),
  createAddress: (customerId: number, payload: CustomerAddressCreate) =>
    api.post<CustomerAddressOut>(`/customers/${customerId}/addresses`, payload),
  updateAddress: (addressId: number, payload: CustomerAddressUpdate) =>
    api.patch<CustomerAddressOut>(`/customers/addresses/${addressId}`, payload),
}

/* -------------------------------------------------------------------------- */
/* Contact messages                                                            */
/* -------------------------------------------------------------------------- */

export const contactMessagesApi = {
  list: (
    params: { cursor?: string | null; limit?: number; status?: string | null } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<ContactMessageOut>>("/contact-messages", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        status: params.status ?? undefined,
      },
      signal,
    }),
  get: (messageId: number, signal?: AbortSignal) =>
    api.get<ContactMessageOut>(`/contact-messages/${messageId}`, { signal }),
  updateStatus: (messageId: number, payload: ContactMessageUpdate) =>
    api.patch<ContactMessageOut>(`/contact-messages/${messageId}`, payload),
}

/* -------------------------------------------------------------------------- */
/* System — settings & audit                                                   */
/* -------------------------------------------------------------------------- */

export const settingsApi = {
  list: (group?: string | null, signal?: AbortSignal) =>
    api.get<SettingOut[]>("/settings", {
      query: { group: group ?? undefined },
      signal,
    }),
  get: (key: string, signal?: AbortSignal) =>
    api.get<SettingOut>(`/settings/${encodeURIComponent(key)}`, { signal }),
  update: (key: string, payload: SettingUpdate) =>
    api.patch<SettingOut>(`/settings/${encodeURIComponent(key)}`, payload),
}

export const auditApi = {
  list: (params: AuditListParams = {}, signal?: AbortSignal) =>
    api.get<CursorPage<AuditLogOut>>("/audit", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        entity_type: params.entity_type ?? undefined,
        actor_user_id: params.actor_user_id ?? undefined,
        action: params.action ?? undefined,
        date_from: params.date_from ?? undefined,
        date_to: params.date_to ?? undefined,
      },
      signal,
    }),
}

/* -------------------------------------------------------------------------- */
/* Analytics                                                                   */
/* -------------------------------------------------------------------------- */

export const analyticsApi = {
  summary: (range: AnalyticsRange, signal?: AbortSignal) =>
    api.get<SummaryOut>("/analytics/summary", { query: { range }, signal }),
  ordersTimeseries: (range: AnalyticsRange, signal?: AbortSignal) =>
    api.get<TimeseriesOut>("/analytics/orders-timeseries", {
      query: { range },
      signal,
    }),
  ordersByStatus: (range: AnalyticsRange, signal?: AbortSignal) =>
    api.get<StatusBreakdownOut>("/analytics/orders-by-status", {
      query: { range },
      signal,
    }),
  topProducts: (range: AnalyticsRange, limit: number, signal?: AbortSignal) =>
    api.get<TopProductOut[]>("/analytics/top-products", {
      query: { range, limit },
      signal,
    }),
  lowStock: (limit: number, signal?: AbortSignal) =>
    api.get<LowStockItemOut[]>("/analytics/low-stock", {
      query: { limit },
      signal,
    }),
}

/* -------------------------------------------------------------------------- */
/* CMS — banners                                                               */
/* -------------------------------------------------------------------------- */

export const bannersApi = {
  list: (
    params: {
      cursor?: string | null
      limit?: number
      placement?: string | null
      is_active?: boolean | null
    } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<BannerOut>>("/banners", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        placement: params.placement ?? undefined,
        is_active: params.is_active ?? undefined,
      },
      signal,
    }),
  get: (bannerId: number, signal?: AbortSignal) =>
    api.get<BannerOut>(`/banners/${bannerId}`, { signal }),
  create: (payload: BannerCreate) => api.post<BannerOut>("/banners", payload),
  update: (bannerId: number, payload: BannerUpdate) =>
    api.patch<BannerOut>(`/banners/${bannerId}`, payload),
  deactivate: (bannerId: number) => api.del(`/banners/${bannerId}`),
}

/* -------------------------------------------------------------------------- */
/* CMS — menus                                                                 */
/* -------------------------------------------------------------------------- */

export const menusApi = {
  list: (
    params: { cursor?: string | null; limit?: number } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<MenuOut>>("/menus", {
      query: { cursor: params.cursor ?? undefined, limit: params.limit },
      signal,
    }),
  get: (menuId: number, signal?: AbortSignal) =>
    api.get<MenuOut>(`/menus/${menuId}`, { signal }),
  update: (menuId: number, payload: MenuUpdate) =>
    api.patch<MenuOut>(`/menus/${menuId}`, payload),
  createItem: (menuId: number, payload: MenuItemCreate) =>
    api.post<MenuItemOut>(`/menus/${menuId}/items`, payload),
  /** Removes the entry and anything nested under it. */
  deleteItem: (itemId: number) => api.del(`/menus/items/${itemId}`),
  updateItem: (itemId: number, payload: MenuItemUpdate) =>
    api.patch<MenuItemOut>(`/menus/items/${itemId}`, payload),
}

/* -------------------------------------------------------------------------- */
/* CMS — pages                                                                 */
/* -------------------------------------------------------------------------- */

export const pagesApi = {
  list: (
    params: { cursor?: string | null; limit?: number; status?: string | null } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<PageOut>>("/pages", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        status: params.status ?? undefined,
      },
      signal,
    }),
  get: (pageId: number, signal?: AbortSignal) =>
    api.get<PageOut>(`/pages/${pageId}`, { signal }),
  update: (pageId: number, payload: PageUpdate) =>
    api.patch<PageOut>(`/pages/${pageId}`, payload),
  create: (payload: PageCreate) => api.post<PageOut>("/pages", payload),
  /** Removes the page, or unpublishes it when a menu still links to it. */
  delete: (pageId: number) => api.del<DeletionResult>(`/pages/${pageId}`),
  /** Back to draft. Distinct from delete now that DELETE removes the page. */
  unpublish: (pageId: number) =>
    api.patch<PageOut>(`/pages/${pageId}`, { status: "draft" }),
}

/* -------------------------------------------------------------------------- */
/* Coupons                                                                     */
/* -------------------------------------------------------------------------- */

export const couponsApi = {
  list: (
    params: { cursor?: string | null; limit?: number; is_active?: boolean | null } = {},
    signal?: AbortSignal
  ) =>
    api.get<CursorPage<CouponOut>>("/coupons", {
      query: {
        cursor: params.cursor ?? undefined,
        limit: params.limit,
        is_active: params.is_active ?? undefined,
      },
      signal,
    }),
  get: (couponId: number, signal?: AbortSignal) =>
    api.get<CouponOut>(`/coupons/${couponId}`, { signal }),
  create: (payload: CouponCreate) => api.post<CouponOut>("/coupons", payload),
  update: (couponId: number, payload: CouponUpdate) =>
    api.patch<CouponOut>(`/coupons/${couponId}`, payload),
  /** Removes the code, or deactivates it once an order has redeemed it. */
  delete: (couponId: number) => api.del<DeletionResult>(`/coupons/${couponId}`),
}
