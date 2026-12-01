# Karobar API Reference

This document covers the API routes currently registered in `backend/routes/api.php`, including routes used by the frontend. It describes the current implementation; examples use illustrative IDs and data.

## Contents

- [Conventions](#conventions)
- [Health, authentication, and account](#health-authentication-and-account)
- [Businesses and settings](#businesses-and-settings)
- [Dashboard](#dashboard)
- [Customers and suppliers](#customers-and-suppliers)
- [Sales and invoices](#sales-and-invoices)
- [Purchases and purchase items](#purchases-and-purchase-items)
- [Expenses](#expenses)
- [Credit and debit notes](#credit-and-debit-notes)
- [Inventory](#inventory)
- [Banking and reconciliation](#banking-and-reconciliation)
- [GST](#gst)
- [Cash tally, activity, and month-end close](#cash-tally-activity-and-month-end-close)
- [Accounting](#accounting)
- [Reports](#reports)
- [Imports](#imports)
- [Scanned bills](#scanned-bills)
- [Support requests](#support-requests)
- [AI Accountant](#ai-accountant)
- [Standard errors and security](#standard-errors-and-security)

## Conventions

- API prefix: `/api`. For example, `GET /api/customers`.
- The frontend uses `VITE_API_URL` as its API base URL; if unset, it uses `/api`.
- All protected endpoints require a Sanctum personal access token:

  ```http
  Authorization: Bearer YOUR_TOKEN
  Accept: application/json
  Content-Type: application/json
  ```

- File uploads use `multipart/form-data`; file downloads return a binary response.
- Except for health, registration, and login, endpoints require authentication.
- Business-scoped routes also require an active business. The server derives the user and business from the authenticated user; do not send `user_id` or `business_id` to choose a scope.
- Resource list endpoints return JSON with the shape described for that resource. Monetary values may be JSON numbers or decimal strings depending on the underlying model/serializer; use decimal-safe handling in clients.
- `PUT` and `PATCH` are both accepted for Laravel API-resource updates where specified below. These update actions validate the same complete payload as creation; send all required fields.
- Successful deletes normally return `204 No Content` with an empty body.

## Health, authentication, and account

### Health

`GET /api/health` — public.

Response `200`:

```json
{ "status": "ok" }
```

### Register

`POST /api/register` — public, rate limited to 10 requests/minute.

```json
{
  "username": "sam.business",
  "email": "sam@example.com",
  "password": "a-secure-password",
  "name": "Sam Business",
  "terms": true
}
```

`username`, `email`, and `password` are required. Username is lowercased and must be 3–50 characters matching letters/numbers plus `.`, `_`, or `-`; password is at least 8 characters. `name` and `terms` are optional.

Response `201`:

```json
{
  "status": "success",
  "message": "User registered successfully!",
  "user": { "id": 7, "username": "sam.business", "name": "Sam Business", "email": "sam@example.com" },
  "token": "1|plain-text-token",
  "token_type": "Bearer"
}
```

Registration does not create a business. Create one with `POST /api/businesses` before using business-scoped endpoints.

### Login

`POST /api/login` — public, rate limited to 5 requests/minute.

```json
{ "login": "sam.business", "password": "a-secure-password" }
```

`login` accepts either username or email.

Response `200` has the same structure as registration, with message `"Login successful!"`. Invalid credentials return `401`.

### Current user

`GET /api/user` — authenticated.

Response `200`:

```json
{
  "status": "success",
  "user": { "id": 7, "username": "sam.business", "name": "Sam Business", "email": "sam@example.com", "active_business_id": 3 }
}
```

### Update account profile

`PATCH /api/account/profile` — authenticated.

```json
{ "name": "Sam Patel", "email": "sam.patel@example.com" }
```

Both fields are required; email must be unique.

Response `200`:

```json
{ "user": { "id": 7, "name": "Sam Patel", "email": "sam.patel@example.com" } }
```

### Change password

`PATCH /api/account/password` — authenticated.

```json
{
  "current_password": "current-password",
  "password": "new-secure-password",
  "password_confirmation": "new-secure-password"
}
```

Response `200`:

```json
{ "message": "Password updated successfully." }
```

An incorrect current password returns `422`.

### Logout

`POST /api/logout` — authenticated; revokes the current access token.

Response `200`:

```json
{ "status": "success", "message": "Logged out successfully." }
```

## Businesses and settings

### List businesses and active business

`GET /api/businesses` — authenticated; does not require an already active business.

Response `200`:

```json
{
  "data": [
    {
      "id": 3,
      "name": "Sam's Store",
      "gst_registration_type": "regular",
      "gstin": "24ABCDE1234F1Z5",
      "gst_return_frequency": "monthly",
      "business_type": "retail_shop",
      "language": "en",
      "state": "Gujarat",
      "city": "Ahmedabad"
    }
  ],
  "active_business": { "id": 3, "name": "Sam's Store" }
}
```

### Create business

`POST /api/businesses` — authenticated.

Required fields: `name`, `gst_registration_type`, `business_type`, `language`, and `state`. `gstin` is required for `regular` or `composition` registration and prohibited for `not_registered`. `gst_return_frequency` is required only for `regular`.

```json
{
  "name": "Sam's Store",
  "gst_registration_type": "regular",
  "gstin": "24ABCDE1234F1Z5",
  "gst_return_frequency": "monthly",
  "business_type": "retail_shop",
  "language": "en",
  "state": "Gujarat",
  "city": "Ahmedabad"
}
```

Business types: `retail_shop`, `wholesale_distribution`, `manufacturing`, `services`, `restaurant_food`, `other`. Languages: `en`, `hi`, `bn`, `mr`, `te`, `ta`.

Response `201`:

```json
{ "business": { "id": 3, "name": "Sam's Store", "gst_registration_type": "regular", "gstin": "24ABCDE1234F1Z5", "gst_return_frequency": "monthly", "business_type": "retail_shop", "language": "en", "state": "Gujarat", "city": "Ahmedabad" } }
```

The created business is selected as active.

### Select active business

`PATCH /api/businesses/active`

```json
{ "business_id": 3 }
```

The ID must belong to the authenticated user.

Response `200`:

```json
{ "active_business": { "id": 3, "name": "Sam's Store" } }
```

### Update active business profile

`PATCH /api/businesses/active/profile` — requires active business.

Accepts the complete business profile fields: `name`, `legal_name`, `gst_registration_type`, `gstin`, `gst_return_frequency`, `business_type`, `language`, `state`, `city`, `address`, `postal_code`, and `phone`. `name`, `gst_registration_type`, `business_type`, `language`, and `state` are required. GST field conditions are the same as business creation.

Response `200`:

```json
{ "business": { "id": 3, "name": "Sam's Store", "legal_name": null, "gst_registration_type": "regular", "gstin": "24ABCDE1234F1Z5", "state": "Gujarat", "city": "Ahmedabad" } }
```

### Notification preferences

`GET /api/notification-preferences`

Response `200`:

```json
{
  "preferences": {
    "invoice_payment_reminders": true,
    "customer_outstanding": true,
    "supplier_payment_reminders": true,
    "low_stock": true,
    "expiring_inventory": true
  }
}
```

`PUT /api/notification-preferences` takes the full preferences object; every listed boolean is required:

```json
{
  "preferences": {
    "invoice_payment_reminders": true,
    "customer_outstanding": true,
    "supplier_payment_reminders": false,
    "low_stock": true,
    "expiring_inventory": true
  }
}
```

Response `200` returns `{ "preferences": { ... } }`.

### Notifications

`GET /api/notifications`

Response `200`:

```json
{
  "data": [
    {
      "key": "invoice:42",
      "category": "invoice_payment_reminders",
      "title": "Invoice payment due",
      "message": "An invoice is due for follow-up. Open invoices to review details.",
      "url": "/invoices",
      "created_at": "2026-11-27",
      "is_read": false
    }
  ],
  "unread_count": 1
}
```

Only generated notifications are returned (at most 20 in the response). Available key prefixes are `invoice`, `supplier`, `stock`, and `expiry`.

`POST /api/notifications/read` marks one currently active notification read:

```json
{ "notification_key": "invoice:42" }
```

Response `200`: `{ "message": "Notification marked as read." }`.

`POST /api/notifications/read-all` marks active notifications read. Response `200`: `{ "message": "Notifications marked as read." }`.

## Dashboard

### Summary

`GET /api/dashboard/summary`

Response `200`:

```json
{
  "today_sales": 1250,
  "today_count": 3,
  "outstanding_balance": 500,
  "customer_count": 12,
  "today_purchases": 400,
  "today_purchase_count": 1,
  "supplier_payables": 900,
  "supplier_count": 4,
  "today_expenses": 125,
  "today_expense_count": 2
}
```

### Today vs. yesterday sales

`GET /api/dashboard/today-net-sales`

Response `200`:

```json
{
  "date": "2026-11-27",
  "today_sales": 1250,
  "yesterday_sales": 1000,
  "difference": 250,
  "difference_percent": 25,
  "comparison": "increase",
  "comparison_label": "↑ 25.00%",
  "comparison_detail": "Sales increased by 25.00% vs yesterday"
}
```

`comparison` is `increase`, `decrease`, `new_sales`, or `no_change`.

### Recent transactions

`GET /api/dashboard/recent-transactions?limit=8`; `limit` is 1–50, default 10.

Response `200`:

```json
{
  "data": [
    {
      "id": 42,
      "type": "sale",
      "title": "Sale",
      "reference": "INV0042",
      "party": "Example Customer",
      "date": "2026-11-27",
      "amount": 1180,
      "created_at": "2026-11-27T09:30:00.000000Z"
    }
  ],
  "meta": { "limit": 8, "total": 1 }
}
```

The list can contain `sale`, `purchase`, and `expense` types.

## Customers and suppliers

Both are active-business scoped. List responses use `data`, `meta`, and `summary`. `meta` contains `current_page`, `last_page`, `per_page`, and `total`.

### Customers

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/customers?search=raj&per_page=15` | Search/list; `search` and `per_page` optional |
| `POST` | `/api/customers` | Create |
| `GET` | `/api/customers/{customer}` | Fetch one |
| `PUT`, `PATCH` | `/api/customers/{customer}` | Update |
| `DELETE` | `/api/customers/{customer}` | Soft delete |
| `GET` | `/api/customers/{customer}/ledger?from=2026-01-01&to=2026-11-27&per_page=25` | Customer invoice and ledger report |

Create/update payload:

```json
{
  "name": "Example Customer",
  "mobile": "9876543210",
  "credit_days": 30,
  "credit_limit": 50000,
  "gstin": null,
  "state": "Gujarat",
  "email": "customer@example.com",
  "address": "Ahmedabad"
}
```

`name` and `credit_days` are required. Other fields are optional/null. `mobile`, when supplied, must be 10 digits; GSTIN, when supplied, must be valid and unique for the business.

List `200` example:

```json
{
  "data": [
    {
      "id": 12,
      "name": "Example Customer",
      "mobile": "9876543210",
      "email": "customer@example.com",
      "credit_days": 30,
      "credit_limit": "50000.00",
      "outstanding_balance": "12500.00",
      "sales_count": 4
    }
  ],
  "meta": { "current_page": 1, "last_page": 1, "per_page": 15, "total": 1 },
  "summary": { "count": 1, "outstanding": "12500.00" }
}
```

Create returns `201` with the customer resource plus `outstanding_balance`. Fetch-one returns `200` with the customer resource, `outstanding_balance`, and `sales_count`. Update returns the updated customer in the same shape. Delete returns `204`.

Customer ledger `200`:

```json
{
  "customer": { "id": 12, "name": "Example Customer", "mobile": "9876543210", "email": "customer@example.com" },
  "summary": {
    "invoice_count": 4,
    "total_invoiced": 20000,
    "total_paid": 7500,
    "outstanding_balance": 12500,
    "credit_sales": 3,
    "last_invoice_date": "2026-11-27"
  },
  "invoices": {
    "data": [{ "id": 42, "invoice_number": "INV0042", "sale_date": "2026-11-27", "total": "5000.00", "balance_due": "2500.00", "items": [] }],
    "meta": { "current_page": 1, "last_page": 1, "per_page": 25, "total": 4 }
  },
  "ledger": {
    "data": [{ "id": 86, "date": "2026-11-27", "source_type": "sale", "source_id": 42, "reference": "INV0042", "description": "Sale INV0042", "debit": 5000, "credit": 0, "lines": [] }],
    "meta": { "current_page": 1, "last_page": 1, "per_page": 25, "total": 4 }
  }
}
```

### Suppliers

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/suppliers?search=abc&per_page=15` | Search/list |
| `POST` | `/api/suppliers` | Create |
| `GET` | `/api/suppliers/{supplier}` | Fetch one |
| `PUT`, `PATCH` | `/api/suppliers/{supplier}` | Update |
| `DELETE` | `/api/suppliers/{supplier}` | Soft delete |

Create/update payload:

```json
{
  "name": "Example Supplier",
  "mobile": "9876543210",
  "credit_days": 30,
  "msme_type": "small",
  "udyam_number": "UDYAM-GJ-01-1234567",
  "gstin": null,
  "state": "Gujarat",
  "email": "supplier@example.com",
  "address": "Ahmedabad"
}
```

`name`, `credit_days`, and `msme_type` are required. `msme_type` is `not_known`, `micro`, `small`, or `medium`; credit days for micro/small suppliers are limited to 45. Remaining fields are optional/null.

List `200` has `data`, `meta`, and `summary`; each supplier includes computed `purchase_balance_due`, `expense_balance_due`, `purchases_count`, and `outstanding_balance`. Example:

```json
{
  "data": [{
    "id": 9,
    "name": "Example Supplier",
    "mobile": "9876543210",
    "credit_days": 30,
    "msme_type": "small",
    "purchase_balance_due": "8000.00",
    "expense_balance_due": "200.00",
    "purchases_count": 3,
    "outstanding_balance": 8200
  }],
  "meta": { "current_page": 1, "last_page": 1, "per_page": 15, "total": 1 },
  "summary": { "count": 1, "outstanding": 8200 }
}
```

Create returns `201`, fetch/update `200`, delete `204`; resource responses contain the supplier fields and computed balance fields.

## Sales and invoices

### Sales CRUD

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/sales?from=2026-11-01&to=2026-11-30&search=INV&per_page=15` | Search/list |
| `POST` | `/api/sales` | Create sale/invoice |
| `GET` | `/api/sales/{sale}` | Fetch sale |
| `PUT`, `PATCH` | `/api/sales/{sale}` | Update sale |
| `DELETE` | `/api/sales/{sale}` | Void (soft delete) sale |

Create/update payload:

```json
{
  "customer_id": 12,
  "sale_date": "2026-11-27",
  "payment_method": "credit",
  "bank_account_id": null,
  "prices_include_gst": false,
  "export_under_lut": false,
  "notes": "Regular order",
  "items": [{
    "product_id": 7,
    "description": "Mustard Oil",
    "quantity": 2,
    "unit_rate": 145,
    "gst_rate": 5,
    "discount": 0,
    "hsn_sac": "1514"
  }]
}
```

`sale_date`, `payment_method`, `prices_include_gst`, `export_under_lut`, and `items` are required. `payment_method` is `cash`, `upi`, `card`, `bank`, or `credit`; `bank_account_id` is required for `bank`. Each item requires `description`, `quantity` (up to 3 decimal places), `unit_rate`, `gst_rate`, and `discount`; `product_id` and `hsn_sac` are optional. `customer_id` may be null for a walk-in cash sale. Totals are calculated by the server.

Sales list `200`:

```json
{
  "data": [{
    "id": 42,
    "invoice_number": "INV0042",
    "customer_name_snapshot": "Example Customer",
    "sale_date": "2026-11-27",
    "payment_method": "credit",
    "subtotal": "290.00",
    "taxable_amount": "290.00",
    "tax_amount": "14.50",
    "total": "304.50",
    "amount_paid": "0.00",
    "balance_due": "304.50",
    "customer": { "id": 12, "name": "Example Customer" },
    "items": []
  }],
  "meta": { "current_page": 1, "last_page": 1, "per_page": 15, "total": 1 },
  "summary": { "count": 1, "total": 304.5, "outstanding": 304.5 }
}
```

Create returns `201`; fetch returns `200` with `customer` and `items`; update returns `200`. Mutations reverse/repost accounting and stock movements. A sale with return notes cannot be updated/deleted. Delete returns `204`.

### Invoice register and printable invoice detail

Invoices are sales exposed through read-only invoice endpoints:

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/invoices?search=INV&from=2026-11-01&to=2026-11-30&status=all&per_page=50` | Invoice register; `status` is `all`, `active`, or `void` |
| `GET` | `/api/invoices/{invoice}` | Fetch one invoice by sale ID |

Invoice-list `200` returns `data`, `meta`, and `summary` with invoices and a computed `status` of `paid`, `unpaid`, or `void`. The single-invoice `200` is a sale object with `customer`, `items`, each item's `product`, and the computed `status`:

```json
{
  "id": 42,
  "invoice_number": "INV0042",
  "customer_name_snapshot": "Example Customer",
  "sale_date": "2026-11-27",
  "payment_method": "cash",
  "subtotal": "1000.00",
  "taxable_amount": "1000.00",
  "tax_amount": "180.00",
  "total": "1180.00",
  "amount_paid": "1180.00",
  "balance_due": "0.00",
  "customer": { "id": 12, "name": "Example Customer", "mobile": "9876543210" },
  "items": [{
    "id": 101,
    "product_id": 7,
    "description": "Sample item",
    "quantity": "2.000",
    "unit_rate": "500.00",
    "gst_rate": "18.00",
    "discount": "0.00",
    "taxable_amount": "1000.00",
    "tax_amount": "180.00",
    "line_total": "1180.00",
    "inventory_cost": "300.00",
    "product": { "id": 7, "name": "Sample item", "sku": "ITEM-7", "current_stock": "6.000" }
  }],
  "status": "paid"
}
```

The invoice path parameter is the numeric sale ID, not `invoice_number`. The endpoint includes voided sales for audit/history; voided sales return `status: "void"`. Records outside the active business return `404`.

## Purchases and purchase items

### Purchase CRUD

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/purchases?from=2026-11-01&to=2026-11-30&search=PUR&per_page=15` | Search/list |
| `POST` | `/api/purchases` | Create purchase |
| `GET` | `/api/purchases/{purchase}` | Fetch purchase |
| `PUT`, `PATCH` | `/api/purchases/{purchase}` | Update purchase |
| `DELETE` | `/api/purchases/{purchase}` | Void (soft delete) purchase |

Create/update payload:

```json
{
  "supplier_id": 9,
  "purchase_date": "2026-11-27",
  "supplier_bill_number": "SUP-1004",
  "supplier_bill_date": "2026-11-26",
  "payment_method": "credit",
  "bank_account_id": null,
  "prices_include_gst": false,
  "claim_input_tax_credit": true,
  "reverse_charge": false,
  "notes": null,
  "items": [{
    "product_id": 7,
    "description": "Mustard Oil",
    "quantity": 10,
    "unit_rate": 120,
    "gst_rate": 5,
    "discount": 0,
    "hsn_sac": "1514",
    "batch_number": "B-100",
    "expiry_date": "2027-11-27"
  }]
}
```

Required top-level fields: `purchase_date`, `payment_method`, `prices_include_gst`, `claim_input_tax_credit`, `reverse_charge`, and `items`. Supplier is required for credit purchases; `bank_account_id` is required for bank payment. Each item requires `description`, `quantity`, `unit_rate`, `gst_rate`, and `discount`; other item fields shown are optional. `expiry_date` must not precede the purchase date. Server calculates totals.

List `200` has `data`, `meta`, and `summary` in the same format as sales. Create returns `201`; fetch returns `200` with `supplier` and `items`; update returns `200`; delete returns `204`. Editing/deleting is blocked when purchase stock has already been consumed or an active debit note is linked.

### Purchase item subresource

`GET /api/purchases/{purchase}/items` returns up to 50 items per page:

```json
{
  "purchase_id": 18,
  "data": [{ "id": 51, "product_id": 7, "description": "Mustard Oil", "quantity": "10.000", "unit_rate": "120.00", "gst_rate": "5.00", "discount": "0.00" }],
  "meta": { "current_page": 1, "last_page": 1, "per_page": 50, "total": 1 }
}
```

`POST /api/purchases/{purchase}/items` adds one item and updates the purchase totals, stock, and journal. Body:

```json
{
  "product_id": 7,
  "description": "Mustard Oil",
  "quantity": 2,
  "unit_rate": 120,
  "gst_rate": 5,
  "discount": 0,
  "hsn_sac": "1514",
  "batch_number": "B-101",
  "expiry_date": "2027-12-01"
}
```

Required: `description`, `quantity`, `unit_rate`, `gst_rate`, and `discount`. Optional fields are `product_id`, `hsn_sac`, `batch_number`, and `expiry_date`.

Response `201`:

```json
{
  "purchase": { "id": 18, "purchase_number": "PUR0018", "total": "1512.00", "balance_due": "1512.00" },
  "item": { "id": 52, "product_id": 7, "description": "Mustard Oil", "quantity": "2.000", "unit_rate": "120.00", "line_total": "252.00" }
}
```

## Expenses

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/expenses?from=2026-11-01&to=2026-11-30&search=rent&per_page=15` | Search/list |
| `POST` | `/api/expenses` | Create |
| `GET` | `/api/expenses/{expense}` | Fetch one |
| `PUT`, `PATCH` | `/api/expenses/{expense}` | Update |
| `DELETE` | `/api/expenses/{expense}` | Soft delete |

Create/update payload:

```json
{
  "expense_date": "2026-11-27",
  "category": "rent",
  "amount": 10000,
  "gst_rate": 18,
  "claim_input_tax_credit": true,
  "payment_method": "bank",
  "bank_account_id": 3,
  "supplier_id": null,
  "scan_bill_id": null,
  "note": "November rent"
}
```

Required: `expense_date`, `category`, `amount`, `gst_rate`, `claim_input_tax_credit`, and `payment_method`. Categories include `rent`, `electricity`, `salary`, `fuel`, `transport`, `internet`, `office_expenses`, `repairs`, `advertising`, `travel`, `bank_charges`, `miscellaneous`, `insurance`, `telephone`, `maintenance`, `professional_fees`, `packaging`, `taxes_licenses`, and `other`. Payment is `cash`, `upi`, `bank`, `card`, or `unpaid`; bank payment requires an active `bank_account_id`. `gst_rate` is `0`, `5`, `12`, `18`, or `28`.

List `200`:

```json
{
  "data": [{
    "id": 5,
    "expense_number": "EXP-20261127-000005",
    "expense_date": "2026-11-27",
    "category": "rent",
    "amount": "10000.00",
    "gst_rate": "18.00",
    "tax_amount": "1800.00",
    "total": "11800.00",
    "payment_method": "bank",
    "amount_paid": "11800.00",
    "balance_due": "0.00",
    "supplier": null,
    "scan_bill": null
  }],
  "meta": { "current_page": 1, "last_page": 1, "per_page": 15, "total": 1 },
  "summary": { "count": 1, "total": 11800, "outstanding": 0 }
}
```

Create returns `201`; fetch/update return `200` with `supplier` and `scanBill` relationships (serialized as `scan_bill`); delete returns `204`. Amounts/tax/total are calculated server-side.

## Credit and debit notes

Both note types are scoped to the active business, include `items`, source transaction, and current journal entry in list results, and return a list `summary`.

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/credit-notes?from=2026-11-01&to=2026-11-30` | List sales credit notes |
| `POST` | `/api/credit-notes` | Create credit note |
| `PUT` | `/api/credit-notes/{note}` | Update credit note |
| `DELETE` | `/api/credit-notes/{note}` | Delete credit note |
| `GET` | `/api/debit-notes?from=2026-11-01&to=2026-11-30` | List purchase debit notes |
| `POST` | `/api/debit-notes` | Create debit note |
| `PUT` | `/api/debit-notes/{note}` | Update debit note |
| `DELETE` | `/api/debit-notes/{note}` | Delete debit note |

Credit-note body:

```json
{
  "sale_id": 42,
  "note_date": "2026-11-27",
  "settlement_method": "cash",
  "bank_account_id": null,
  "reason": "Returned unopened items",
  "items": [{ "item_id": 101, "quantity": 1 }]
}
```

Debit-note body uses `purchase_id` instead of `sale_id` and `item_id` must be a purchase line item ID. `note_date`, settlement, and at least one item are required. Settlement is `cash`, `upi`, `card`, `bank`, or `credit`; bank settlement requires a valid `bank_account_id`. Quantities must be positive with up to 3 decimal places and cannot exceed available return quantity. An updated note must keep its original sale/purchase link.

Create returns `201`; update returns `200`; both return a note resource:

```json
{
  "id": 14,
  "note_type": "credit",
  "note_number": "CN-20261127-000014",
  "sale_id": 42,
  "purchase_id": null,
  "counterparty_name_snapshot": "Example Customer",
  "note_date": "2026-11-27",
  "settlement_method": "cash",
  "reason": "Returned unopened items",
  "taxable_amount": "100.00",
  "tax_amount": "5.00",
  "total": "105.00",
  "current_journal_entry_id": 88,
  "items": [{ "id": 25, "original_sale_item_id": 101, "quantity": "1.000", "line_total": "105.00" }],
  "current_journal_entry": { "id": 88, "lines": [] }
}
```

List `200`:

```json
{
  "data": [{ "id": 14, "note_type": "credit", "note_number": "CN-20261127-000014", "sale_id": 42, "note_date": "2026-11-27", "total": "105.00", "items": [], "sale": { "id": 42, "invoice_number": "INV0042" }, "current_journal_entry": { "id": 88, "lines": [] } }],
  "summary": { "count": 1, "total": 105 }
}
```

Delete returns `200` with `{ "message": "The return note was deleted and its effects were reversed." }`. Journal history is reversed rather than removed. Editing/deleting can fail if returned stock has subsequently been consumed or adjusted.

## Inventory

### Products

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/inventory/products?search=oil&category_id=2&per_page=50` | List/search; `per_page` max 100 |
| `POST` | `/api/inventory/products` | Create product/service |
| `PATCH` | `/api/inventory/products/{product}` | Update |
| `DELETE` | `/api/inventory/products/{product}` | Soft delete; stock must be zero |
| `PATCH` | `/api/inventory/products/{product}/stock` | Set physical counted stock |

Create/update payload fields:

```json
{
  "category_id": 2,
  "name": "Mustard Oil",
  "sku": "OIL-1L",
  "barcode": "890000000001",
  "hsn_sac": "1514",
  "unit_code": "pcs",
  "gst_rate": 5,
  "purchase_price": 120,
  "selling_price": 145,
  "is_service": false,
  "track_stock": true,
  "batch_tracking": true,
  "low_stock_threshold": 10,
  "opening_quantity": 42,
  "opening_unit_cost": 120,
  "opening_batch_number": "B-001",
  "opening_expiry_date": "2027-11-27"
}
```

`name` and `gst_rate` are required. GST rate must be `0`, `0.25`, `3`, `5`, `12`, `18`, `28`, or `40`. Opening-stock fields are optional; `opening_unit_cost` is required with `opening_quantity`. Service items cannot carry stock. Batch and expiry require batch tracking.

Product-list response `200`:

```json
{
  "data": [{
    "id": 7,
    "name": "Mustard Oil",
    "sku": "OIL-1L",
    "unit_code": "pcs",
    "gst_rate": "5.00",
    "purchase_price": "120.00",
    "selling_price": "145.00",
    "track_stock": true,
    "current_stock": "42.000",
    "category": { "id": 2, "name": "Grocery" }
  }],
  "meta": { "current_page": 1, "last_page": 1, "total": 1 },
  "categories": [{ "id": 2, "name": "Grocery", "products_count": 1 }],
  "summary": { "products": 1, "low_stock": 0, "stock_value": 5040 }
}
```

Create returns `201` with product and category; update and stock adjustment return `200` with product. Delete returns `204`.

Stock adjustment body:

```json
{ "counted_quantity": 40, "notes": "Physical count" }
```

### Product categories

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/inventory/categories` | List categories |
| `POST` | `/api/inventory/categories` | Create category |
| `DELETE` | `/api/inventory/categories/{category}` | Delete category and uncategorize its products |

Create body: `{ "name": "Grocery" }`. Response `201` is the category resource. List `200`: `{ "data": [{ "id": 2, "name": "Grocery", "products_count": 8 }] }`. Delete returns `204`. There is no category update endpoint.

### Reorder and expiry

`GET /api/inventory/reorder` returns low-stock tracked products with `sold_last_30_days`, `last_supplier`, and `suggested_order_quantity`:

```json
{ "data": [{ "id": 7, "name": "Mustard Oil", "current_stock": "2.000", "low_stock_threshold": "10.000", "sold_last_30_days": 12, "last_supplier": "Example Supplier", "suggested_order_quantity": 18 }] }
```

`GET /api/inventory/expiring?days=30` accepts `days` of `30`, `60`, or `90` (default 30). Response:

```json
{ "data": [{ "id": 25, "product_id": 7, "batch_number": "B-001", "quantity_remaining": "4.000", "expiry_date": "2026-12-10", "product": { "id": 7, "name": "Mustard Oil", "sku": "OIL-1L", "unit_code": "pcs" } }], "days": 30 }
```

## Banking and reconciliation

### Bank accounts

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/banking/accounts` | List active bank accounts |
| `POST` | `/api/banking/accounts` | Create |
| `PATCH` | `/api/banking/accounts/{account}` | Update |
| `DELETE` | `/api/banking/accounts/{account}` | Permanently delete if no statement history |

Create/update body:

```json
{
  "name": "Current Account",
  "bank_name": "Example Bank",
  "account_number": "00001234",
  "ifsc": "EXAM0001234",
  "upi_id": "store@example"
}
```

`name`, `bank_name`, `account_number`, and `ifsc` are required. `upi_id` is optional. The server normalizes and hashes account number; API responses expose `account_last4` rather than the full account number.

List `200`:

```json
{ "data": [{ "id": 3, "name": "Current Account", "bank_name": "Example Bank", "account_last4": "1234", "ifsc": "EXAM0001234", "upi_id": "store@example", "unreconciled_count": 2 }] }
```

Create returns `201`, update `200`, delete `204`. An account with statement history cannot be deleted (`422`).

### Import bank statement

`POST /api/banking/accounts/{account}/statements` — multipart upload:

```text
statement: statement.csv
```

CSV must include Date and Description plus either Amount or both Debit and Credit columns. Optional columns include Type and Reference. Up to 5,000 transactions per file.

Response `201`:

```json
{ "imported": 18, "duplicates_skipped": 2, "total_rows": 20 }
```

### Reconciliation

`GET /api/banking/accounts/{account}/reconciliation`:

```json
{
  "account": { "id": 3, "name": "Current Account", "account_last4": "1234" },
  "statement_transactions": [{ "id": 21, "transaction_date": "2026-11-27", "description": "Customer payment", "reference": "UPI123", "amount": 500, "reconciled_at": null }],
  "book_transactions": [{ "id": 86, "date": "2026-11-27", "description": "Sale INV0042", "source_type": "sale", "source_id": 42, "amount": 500 }],
  "reconciled_transactions": [],
  "legacy_unassigned_entries": []
}
```

`POST /api/banking/accounts/{account}/reconciliation` matches a statement line to a book journal line:

```json
{ "statement_transaction_id": 21, "journal_line_id": 86 }
```

Response `200` is the updated bank statement transaction. Amount and direction must match, and neither line can already be reconciled.

`PATCH /api/banking/accounts/{account}/legacy-lines/{journalLine}` assigns an older unassigned bank journal line. Response `200`: `{ "message": "Book entry assigned to bank account." }`.

`DELETE /api/banking/accounts/{account}/reconciliation/{transaction}` unmatches a statement item. Response `204`.

## GST

### GST report

`GET /api/gst/report?month=2026-11` — `month` optional; defaults to current month.

Response `200` includes:

```json
{
  "month": "2026-11",
  "period": { "from": "2026-11-01", "to": "2026-11-30" },
  "business": { "name": "Sam's Store", "gstin": "24ABCDE1234F1Z5", "registration_type": "regular", "state_code": "24" },
  "summary": {
    "taxable_sales": 10000,
    "output_tax": { "igst": 0, "cgst": 450, "sgst": 450, "total": 900 },
    "taxable_purchases_and_expenses": 4000,
    "input_tax_credit": { "igst": 0, "cgst": 180, "sgst": 180, "total": 360 },
    "reverse_charge_tax": { "igst": 0, "cgst": 0, "sgst": 0, "total": 0 },
    "liability_after_setoff": { "igst": 0, "cgst": 270, "sgst": 270, "total": 540 },
    "setoff_used": {},
    "input_tax_credit_remaining": {}
  },
  "rate_summary": [],
  "gstr1": { "b2b": [], "b2c": [], "credit_notes": [], "documents_issued": { "invoices": 0, "credit_notes": 0, "debit_notes": 0 } },
  "hsn_summary": []
}
```

GST summary bucket values are calculated for the requested period. Lists contain the corresponding transaction detail.

### GST export

`GET /api/gst/export?month=2026-11&format=json` accepts `format=json` (default) or `format=csv`. JSON returns the same structure as the report. CSV downloads a file named `gst-report-YYYY-MM.csv`.

## Cash tally, activity, and month-end close

### Cash tally

`GET /api/cash-tally?date=2026-11-27` — date optional, defaults to today.

Response `200`:

```json
{
  "date": "2026-11-27",
  "book_amount": 1250,
  "tally": { "id": 3, "counted_date": "2026-11-27", "book_amount": "1250.00", "counted_amount": "1240.00", "difference": "-10.00", "note": null },
  "recent": []
}
```

`POST /api/cash-tally`:

```json
{ "counted_date": "2026-11-27", "counted_amount": 1240, "note": "End-of-day count" }
```

`counted_date` and `counted_amount` are required; only one tally per date is allowed and historical entries cannot be inserted before a later tally.

Response `201`:

```json
{ "data": { "id": 3, "counted_date": "2026-11-27", "book_amount": "1250.00", "counted_amount": "1240.00", "difference": "-10.00", "note": "End-of-day count", "journal_entry_id": 86 } }
```

### Activity log

`GET /api/activity?from=2026-11-01&to=2026-11-30&search=invoice&per_page=50`

All parameters are optional; `per_page` is 1–100.

Response `200`:

```json
{
  "data": [{
    "id": 88,
    "title": "Sale recorded",
    "source_type": "sale",
    "source_id": 42,
    "description": "Sale INV0042",
    "entry_date": "2026-11-27",
    "created_at": "2026-11-27T09:30:00.000000Z",
    "user": "Sam Patel",
    "amount": 1180,
    "is_reversal": false
  }],
  "meta": { "current_page": 1, "last_page": 1, "per_page": 50, "total": 1 }
}
```

### Month-end close checklist

`GET /api/month-end-close?month=2026-11` — optional `month` in `YYYY-MM`; defaults to current month.

Response `200`:

```json
{
  "month": "2026-11",
  "period": { "from": "2026-11-01", "to": "2026-11-30" },
  "progress": { "completed": 2, "total": 7, "percentage": 29 },
  "data": [{
    "key": "bank_reconciliation",
    "title": "Match bank transactions",
    "description": "2 imported transactions are still unmatched.",
    "status": "needs_attention",
    "count": 2,
    "href": "/banking"
  }]
}
```

Checklist entries include bank reconciliation, cash tally, scanned bills, GST, inventory, customer overdues, and MSME payables.

## Accounting

### Journal entries

`GET /api/journal-entries?from=2026-11-01&to=2026-11-30&account_code=cash&search=opening&per_page=50`

Response `200`:

```json
{
  "data": [{
    "id": 86,
    "entry_date": "2026-11-27",
    "source_type": "manual_adjustment",
    "source_id": 1,
    "description": "Opening cash",
    "lines": [{ "account_code": "cash", "debit": "500.00", "credit": "0.00" }],
    "debit_total": "500.00",
    "credit_total": "500.00"
  }],
  "meta": { "current_page": 1, "last_page": 1, "per_page": 50, "total": 1 },
  "summary": { "count": 1, "debits": 500, "credits": 500 }
}
```

`POST /api/journal-entries` posts a manual balanced journal. Body:

```json
{
  "entry_date": "2026-11-27",
  "narration": "Owner contribution",
  "lines": [
    { "account_code": "cash", "debit": 1000, "credit": 0 },
    { "account_code": "capital", "debit": 0, "credit": 1000 }
  ]
}
```

`entry_date` cannot be in the future; there must be 2–50 lines; each line must contain exactly one positive debit or credit; totals must balance. Response `201` is the posted journal entry with lines.

### Chart of accounts

`GET /api/chart-of-accounts`

Response `200` groups accounts under `data` by account type. Account fields include `account_code`, `display_code`, `name`, `account_type`, `group_name`, `normal_balance`, `is_system`, `is_required`, `has_transactions`, `can_delete`, `debit_total`, `credit_total`, and `balance`.

`POST /api/chart-of-accounts` creates a custom account:

```json
{ "display_code": "6100", "name": "Packaging expense", "account_type": "expenses", "group_name": "Operating expenses" }
```

Response `201` is the new account with computed balance/capability flags.

`PATCH /api/chart-of-accounts/{accountCode}` edits either a system account override (`name`, `group_name`) or custom account (`display_code`, `name`, `account_type`, `group_name`). System accounts prohibit changing display code/type. Response `200` is the updated account.

`DELETE /api/chart-of-accounts/{accountCode}` returns `204`. Required system accounts cannot be deleted; accounts with journal history cannot be deleted. Deleting a system account hides it for the business.

### Opening balances

`GET /api/opening-balances`

Response `200` includes `opening_date`, account groups (`assets`, `liabilities`, `equity`) with each account's `opening_amount`, and `summary` containing `debits`, `credits`, and `opening_balance_equity`.

`PUT /api/opening-balances`:

```json
{
  "opening_date": "2026-04-01",
  "balances": [
    { "account_code": "cash", "amount": 1000, "side": "debit" },
    { "account_code": "capital", "amount": 1000, "side": "credit" }
  ]
}
```

The API replaces prior opening-balance journal entries and automatically balances through opening-balance equity. Response `200` returns the updated opening-balance view, same shape as GET.

## Reports

All reports use:

```http
GET /api/reports/{report}?from=2026-01-01&to=2026-11-27
```

Optional query fields: `from`, `to`; `account_code` is used by `account-ledgers`. Dates default to year-start through today, except `cash-forecast` defaults to today through 90 days ahead. Supported `report` values:

`income-tax-compliance`, `business-checkup`, `cash-forecast`, `profit-by-product`, `profit-and-loss`, `balance-sheet`, `cash-flow`, `sales`, `purchases`, `expenses`, `receivables`, `payables`, `customer-ledgers`, `vendor-ledgers`, `inventory`, `trial-balance`, `day-book-journal`, `account-ledgers`.

Most return a common professional-report envelope:

```json
{
  "report": "receivables",
  "period": { "from": "2026-01-01", "to": "2026-11-27" },
  "title": "Receivables",
  "columns": [
    { "key": "reference", "label": "Invoice" },
    { "key": "party", "label": "Customer" },
    { "key": "balance", "label": "Outstanding", "numeric": true }
  ],
  "rows": [{
    "reference": "INV0042",
    "party": "Example Customer",
    "due_date": "2026-11-20",
    "total": 1180,
    "balance": 500,
    "status": "Overdue"
  }],
  "summary": { "open_invoices": 1, "outstanding": 500, "overdue": 500 },
  "notes": []
}
```

The `columns` and row shape vary by report. Report-specific row fields:

| Report | Row contents / summary |
|---|---|
| `sales` | Invoice, date, customer, total, paid, balance; totals include document count, sales total, collected, outstanding |
| `purchases` | Purchase reference/date/supplier/total/paid/balance; document and balance totals |
| `expenses` | Expense reference/date/category/supplier/total/balance; document and expense totals |
| `receivables` | Open invoice, customer, due date, invoice total, outstanding and `Open`/`Overdue`; open invoice count, outstanding, overdue |
| `payables` | Purchase/expense reference, type, date, supplier, due date, outstanding; open item count and outstanding |
| `customer-ledgers` | Date, customer, invoice, invoice total, paid, balance |
| `vendor-ledgers` | Date, supplier, reference/type, amount paid, balance |
| `inventory` | Product, stock, stock value and inventory alerts |
| `profit-by-product` | Product, quantity, taxable sales, recorded stock cost, gross profit |
| `profit-and-loss` | Income/expense account rows, totals, net profit |
| `income-tax-compliance` | Profit/compliance summary and applicable notes |
| `balance-sheet` | Asset, liability, and equity account rows and totals as of `to` |
| `trial-balance` | Account code/name/type, debit and credit totals as of `to` |
| `account-ledgers` | Account transaction rows and opening/closing balances; pass `account_code` |
| `day-book-journal` | Journal entries/lines for the selected period |
| `cash-flow` | Cash-flow movement and totals for the period |
| `cash-forecast` | Known receivables and payments due over the selected horizon |
| `business-checkup` | Business-health indicators and follow-up notes |

Invalid report names return `404`; invalid dates return `422`.

## Imports

### List imports

`GET /api/imports`

Response `200`:

```json
{
  "data": [{ "id": 5, "import_type": "journal_vouchers_csv", "original_name": "journal.csv", "status": "previewed", "preview_data": { "entries": [], "errors": [] } }],
  "meta": { "current_page": 1, "last_page": 1, "per_page": 20, "total": 1 }
}
```

### Preview import

`POST /api/imports/{type}/preview` — multipart/form-data; supported `type`: `tally_xml`, `opening_balances_csv`, `journal_vouchers_csv`.

```text
file: import.csv (or XML/TXT for tally_xml)
opening_date: 2026-04-01 (optional)
```

The preview validates/parses without posting journal entries.

Response `201`:

```json
{
  "data": {
    "id": 5,
    "import_type": "journal_vouchers_csv",
    "original_name": "journal.csv",
    "status": "previewed",
    "preview_data": {
      "entries": [{ "entry_date": "2026-11-27", "source_type": "journal_voucher_import", "description": "JV-001", "lines": [] }],
      "errors": []
    }
  },
  "summary": { "entries": 1, "lines": 2, "errors": 0 }
}
```

Imports support up to 5,000 CSV rows. Resolve all preview errors before commit.

### Commit import

`POST /api/imports/{dataImport}/commit`

Response `200`:

```json
{
  "data": { "id": 5, "status": "committed", "committed_at": "2026-11-27T09:30:00.000000Z" },
  "result": { "journal_entry_ids": [86], "entries_posted": 1 }
}
```

An import may only be committed once. Imports with preview errors or no valid entries return `422`.

## Scanned bills

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/scan-bills?per_page=15` | List uploads |
| `POST` | `/api/scan-bills` | Upload image/PDF |
| `GET` | `/api/scan-bills/{scanBill}` | Fetch upload metadata |
| `GET` | `/api/scan-bills/{scanBill}/file` | Download/view private file |
| `DELETE` | `/api/scan-bills/{scanBill}` | Delete file and record |

Upload uses multipart/form-data with `file` (JPG, JPEG, PNG, or PDF; max 10 MB).

List `200`:

```json
{
  "data": [{ "id": 10, "original_name": "bill.pdf", "mime_type": "application/pdf", "file_size": 28120, "status": "needs_review", "expense": null }],
  "meta": { "current_page": 1, "last_page": 1, "per_page": 15, "total": 1 }
}
```

Create returns `201` with metadata, never a public file path. Fetch returns `200` with metadata and linked expense (if recorded). File endpoint returns the private binary file with its content type. Delete returns `204`.

## Support requests

`GET /api/support-requests` returns the authenticated user's latest 100 in-app tickets:

```json
{
  "data": [{
    "id": 4,
    "reference": "KAR-000004",
    "subject": "Unable to reconcile a statement",
    "urgency": "normal",
    "description": "The statement transaction does not match the book entry.",
    "status": "open",
    "business": "Sam's Store",
    "created_at": "2026-11-27T09:30:00.000000Z"
  }]
}
```

`POST /api/support-requests`:

```json
{
  "subject": "Unable to reconcile a statement",
  "urgency": "normal",
  "description": "The statement transaction does not match the book entry."
}
```

`urgency` is `low`, `normal`, `high`, or `urgent`; description must be 10–5,000 characters.

Response `201`:

```json
{
  "message": "Your request has been saved.",
  "data": {
    "id": 4,
    "reference": "KAR-000004",
    "subject": "Unable to reconcile a statement",
    "urgency": "normal",
    "description": "The statement transaction does not match the book entry.",
    "status": "open",
    "business": "Sam's Store",
    "created_at": "2026-11-27T09:30:00.000000Z"
  }
}
```

Tickets are stored in-app. These endpoints do not send email or expose a staff-reply workflow.

## AI Accountant

AI endpoints require an active business. `POST /api/ai-accountant/chat` and `POST /api/ai-accountant/confirm` are rate limited to 30 requests/minute.

### Settings

`GET /api/ai-accountant/settings` — requires authentication and an active business.

Response `200` includes the full settings table data only when `APP_ENV=local`. This includes the plaintext `api_key`, so do not enable this in a shared or production environment.

```json
{
  "configured": true,
  "message": "AI Accountant is securely configured for this business.",
  "data": [
    {
      "id": 1,
      "provider": "omegaplus",
      "api_key": "your-plaintext-api-key",
      "base_url": "https://api.omegaplusapi.com",
      "model": "claude-quantum-lite-1",
      "temperature": 0.7,
      "max_tokens": 2048,
      "last_verified_at": null,
      "created_at": "2026-11-26T15:00:00.000000Z",
      "updated_at": "2026-11-26T15:00:00.000000Z"
    }
  ]
}
```

Outside the local environment, `data` is `null`. If the settings table is empty, the local response contains an empty `data` array and `configured` is `false`.

### List/open/delete conversations

| Method | Endpoint | Purpose |
|---|---|---|
| `GET` | `/api/ai-accountant/conversations` | List current business conversations |
| `GET` | `/api/ai-accountant/conversations/{conversation}` | Fetch conversation and messages |
| `DELETE` | `/api/ai-accountant/conversations/{conversation}` | Delete conversation |

List response `200`: `{ "data": [{ "id": 5, "title": "What were my sales?", "created_at": "...", "updated_at": "..." }] }`.

Open response `200`:

```json
{
  "id": 5,
  "title": "What were my sales?",
  "messages": [
    { "role": "user", "content": "What were my sales?" },
    { "role": "assistant", "content": "Recorded sales were ...", "action": null }
  ]
}
```

Delete returns `204`.

### Chat

`POST /api/ai-accountant/chat`

```json
{
  "message": "Record a cash sale of two items for 500 rupees each",
  "history": [{ "role": "user", "content": "Previous message" }],
  "conversation_id": 5,
  "image": null
}
```

`message` is required; history and image are optional. History is capped at 20 messages, and image can contain base64 data. When not configured, response `200` has `configured: false` and an explanatory message. A configured response includes:

```json
{
  "conversation_id": 5,
  "configured": true,
  "message": "I prepared a sale for your review.",
  "kind": "proposal",
  "action": { "type": "sale", "payload": { "sale_date": "2026-11-27", "payment_method": "cash", "items": [] } },
  "suggestions": ["Show today's sales"]
}
```

`kind` is `answer` or `proposal`; proposals are not posted until confirmed. Provider failures return `502`.

### Confirm proposed action

`POST /api/ai-accountant/confirm`

```json
{
  "action": {
    "type": "sale",
    "operation": "create",
    "payload": {
      "sale_date": "2026-11-27",
      "payment_method": "cash",
      "customer_id": null,
      "prices_include_gst": false,
      "export_under_lut": false,
      "items": [{ "description": "Sample item", "quantity": 2, "unit_rate": 500, "gst_rate": 0, "discount": 0 }]
    }
  }
}
```

`action.type` is `sale`, `purchase`, `expense`, or `product`. `operation` may be `create` or `update`; updates require `action.id`. Payload follows the corresponding create/update API. Response wraps the underlying created/updated resource:

```json
{ "message": "Entry posted successfully.", "data": { "id": 42, "invoice_number": "INV0042", "total": "1000.00" } }
```

Product actions use message `"Product saved successfully."`.

## Standard errors and security

Typical errors:

- `401 Unauthorized`: absent/invalid/expired bearer token.
- `404 Not Found`: resource is not present in the active business (or route does not exist).
- `409 Conflict`: business-scoped endpoint used before a business is selected/created.
- `422 Unprocessable Entity`: validation or business-rule failure.
- `429 Too Many Requests`: endpoint rate limit exceeded.
- `502 Bad Gateway`: AI provider unavailable.

Laravel validation response example:

```json
{
  "message": "The given data was invalid.",
  "errors": {
    "items.0.quantity": ["The items.0.quantity field is required."]
  }
}
```

The frontend stores the bearer token in browser `localStorage` under key `token`; external clients should store tokens securely and use HTTPS. Never log or share bearer tokens. Do not send a user or business ID to override server-side scoping.
