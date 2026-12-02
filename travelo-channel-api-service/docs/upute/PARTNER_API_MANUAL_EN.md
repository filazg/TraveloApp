# TraveloAPP Partner API

## Partner integration manual

The interface a partner uses to search departures, reserve and confirm tickets
under its own name, and cancel them when needed.

**VERSION 1.07 · ISSUED 2 Dec 2026**

---

## What is new in 1.07

- Seats are taken when the **order** is placed: if there are not enough, `409`
  is returned by `/order` and no order is created.
- An order holds its seats for **10 minutes** (`expires_at` in the `/order`
  response and in `/order_details`). If not confirmed by then, it is cancelled
  automatically and the seats are released; a late confirmation returns
  `400 Order expired`.
- `/cancel_order` also cancels an unconfirmed order and releases its seats at
  once.
- The control code for `/order_details` and `/tickets_pdf` can also be
  calculated as `k` + `order_uuid`, without the order amount.

Existing calls and fields are unchanged. An integration built on 1.06 keeps
working; the difference is that a shortage of seats is now reported already on
`/order`, and confirmation must arrive within 10 minutes of the order.

## What is new in 1.06

- **`ticket_qr_code`** on every ticket in `/confirm_order`, `/cancel_order` and
  `/order_details` — the content of the QR code printed on the ticket.
- **`POST /tickets_pdf`** — PDF of the tickets of a confirmed order.
- **`POST /order_details`** — order status and all of its tickets.
- Cancelling only the tickets of one departure (`trip`).
- Clarified how amounts are written in the control code.

Existing calls and fields are unchanged — an integration built on 1.05 keeps
working.

---

## Before you start

You receive the **base URL** — separate for test and production — together with
your credentials. Every path in this manual is appended to it:

```
<base-url>/auth/api_sales_login
<base-url>/search_trip
...
```

Moving from test to production changes only the address; request bodies and the
control code calculation stay the same.

**What you get from us:**

| Item | Purpose |
| --- | --- |
| `TID` | your terminal identifier |
| `OTP` | password used to log in |
| `k` | secret key for the control code — never sent in any request |

The key `k` never travels over the network. It is used to **sign** requests, so
keep it on your server; anyone holding it can order in your name.

**Rate limits:** login 10 requests per minute, all other calls 120 per minute
per IP address.

**Format:** `Content-Type: application/json`. Dates are `YYYY-MM-DD`.

---

## Login

```
POST /auth/api_sales_login
Content-Type: application/json

{ "tid": "SABOOK001", "otp": "<your-otp>" }
```

```json
{ "msg": "token created", "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6..." }
```

The token is valid for **24 hours** and goes into the header of every further
request:

```
Authorization: Bearer <token>
```

An expired or invalid token returns `401`. Log in again — do not log in before
every call.

---

## Control code

Requests that move money or create an obligation are signed with the
`control_code` field. The code is **SHA512, hexadecimal**, computed over the key
`k` and the field values **in exactly this order**:

| Endpoint | What is concatenated |
| --- | --- |
| `/search_trip` | `k` + `travel_from` + `travel_date` + `travel_to` |
| `/order` | `k` + `order_number` + number of lines in `order_items` + sum of `total_item_price` |
| `/confirm_order` | `k` + `order_uuid` + `order_number` + `total_amount` |
| `/cancel_order` | `k` + `order_uuid` + `order_number` + `total_amount` |
| `/order_details` | `k` + `order_uuid` + `order_number` + `total_amount`, or `k` + `order_uuid` |
| `/tickets_pdf` | `k` + `order_uuid` + `order_number` + `total_amount`, or `k` + `order_uuid` |

Numbers are concatenated with no spaces or separators, in their **shortest
decimal form**: no trailing zeros, and no decimal point for whole amounts.

| Amount | In the code |
| --- | --- |
| 50 | `50` |
| 50.00 | `50` |
| 12.50 | `12.5` |
| 7.25 | `7.25` |

`50.00` or `12.50` in the code give `400 Invalid control_code`. Round a sum of
amounts to two decimals before writing it, to avoid floating-point remainders
(`12.299999999999999` instead of `12.3`).

The number of items for `/order` is the number of **lines** in `order_items`,
not the total of the `quantity` values.

`total_amount` for confirmation, cancellation, order details and the PDF is the
sum of `total_item_price` over the order lines, rounded to two decimals. The
`/order` response returns it, so you do not need to compute it yourself.

Worked example — order `110400` with two lines (Redovna, quantity 3,
`total_item_price` 63.72; Djeca 3-12, quantity 1, `total_item_price` 13.27):

| Endpoint | String that is hashed |
| --- | --- |
| `/order` | `k` + `110400` + `2` + `76.99` |
| `/confirm_order`, `/cancel_order` | `k` + `order_uuid` + `110400` + `76.99` |

For confirmation, cancellation, order details and the PDF you **do not send** `order_number` and
`total_amount` — we take them from the order on our side, while you put them
into the code from the response you received when the order was created. That
way the code cannot be built over an amount that is not ours.

For order details and the PDF the short form `k` + `order_uuid` is accepted as
well, so you can retrieve an order later without keeping its amount. Both forms
are valid; use whichever suits you.

Example (Node.js):

```js
const crypto = require("crypto");

const control_code = crypto
    .createHash("sha512")
    .update(k + "HR479" + "2026-09-05" + "HR364")
    .digest("hex");
```

If the code does not match, the response is `400 Invalid control_code`.

---

## Sales flow

An order goes through three states:

```
/order            ->  DRAFT       order recorded, seats held for 10 minutes, no tickets yet
/confirm_order    ->  CONFIRMED   seats taken, tickets issued
/cancel_order     ->  CANCELED    all tickets voided, seats released
```

Free seats are checked when the **order** is placed: if there are not enough,
`/order` returns `409` and no order is created. A successful order **holds the
seats for 10 minutes** (until `expires_at` in the response). If it is not
confirmed by then, the order is cancelled automatically (`CANCELED`) and the
seats are released; confirmation then returns `400 Order expired`. You can also
cancel an unconfirmed order yourself with `/cancel_order` — the seats are
released at once.

---

### 1. Harbors

```
GET /harbors
Authorization: Bearer <token>
```

```json
{
  "harbors": [
    {
      "harbor_name": "Split",
      "harbor_code": "HR479",
      "harbor_longitude": null,
      "harbor_latitude": null,
      "harbor_region": "LUČKA UPRAVA SPLIT",
      "harbor_country": null
    }
  ]
}
```

In every further call a harbor is identified by **`harbor_code`**.

---

### 2. Departure search

```
POST /search_trip
Authorization: Bearer <token>

{
  "travel_from": "HR479",
  "travel_to": "HR364",
  "travel_date": "2026-09-05",
  "control_code": "<sha512>"
}
```

```json
{
  "trips": [
    {
      "trip_uuid": "9d01110a-2c95-44d4-b301-784708d9ff94",
      "departure": "05.09.2026. 08:00",
      "arrival": "05.09.2026. 09:00",
      "departure_harbor_id": "HR479",
      "departure_harbor_name": "Split",
      "arrival_harbor_id": "HR364",
      "arrival_harbor_name": "Hvar",
      "line_code": "647",
      "line_name": "Split – Milna – Hvar – Korčula – Pomena – Dubrovnik",
      "prices": [
        {
          "ticket_type_uuid": "f6a99f5f-174d-4f00-a38b-f3e79dfc91a0",
          "ticket_type_name": "Redovna",
          "price": 25,
          "capacity": 100,
          "description": null
        }
      ]
    }
  ]
}
```

- `trip_uuid` is what you send in the order.
- **The price is your purchase price**, the one we invoice you at — not the
  price you charge the passenger. Depending on the agreement it is sent with or
  without VAT; the harbor fee is always included.
- Departure times are in local time, formatted `DD.MM.YYYY. HH:mm`.
- `capacity` is informative. Seats are guaranteed only by a successful
  confirmation.
- **Departures whose time has passed are not returned.** An empty `trips` means
  there is no departure on that route that day — it is not an error.

---

### 3. Order

```
POST /order
Authorization: Bearer <token>

{
  "order_number": "BW-2026-000123",
  "order_items": [
    {
      "trip_uuid": "9d01110a-2c95-44d4-b301-784708d9ff94",
      "ticket_type_uuid": "f6a99f5f-174d-4f00-a38b-f3e79dfc91a0",
      "ticket_type_name": "Redovna",
      "quantity": 2,
      "single_item_price": 25,
      "total_item_price": 50
    }
  ],
  "control_code": "<sha512>"
}
```

```json
{
  "msg": "order created",
  "order_uuid": "f0a1…",
  "order_number": "BW-2026-000123",
  "order_items": [ … ],
  "total_amount": 50,
  "expires_at": "2026-09-01T10:10:00.000Z"
}
```

`expires_at` (UTC, ISO 8601) is the moment until which the order holds its
seats; confirm it before then.

`order_number` is **your** order number; it identifies the order later on the
settlement. `total_amount` is the amount of the order rounded to two decimals —
the value you put into the control code for confirmation, cancellation, order
details and the PDF. `order_uuid` is ours — store it, you need it for confirmation,
cancellation, order details and the ticket PDF.

---

### 4. Order confirmation

```
POST /confirm_order
Authorization: Bearer <token>

{ "order_uuid": "f0a1…", "control_code": "<sha512>" }
```

```json
{
  "tickets": [
    {
      "ticket_uuid": "…",
      "ticket_code": "HEXNYZ7DHA",
      "order_uuid": "f0a1…",
      "order_number": "BW-2026-000123",
      "ticket_type_name": "Redovna",
      "ticket_single_price": 25,
      "ticket_is_active": true,
      "ticket_is_canceled": false,
      "ticket_departure": "05.09.2026. 08:00",
      "line_code": "647",
      "ticket_departure_harbor_name": "Split",
      "ticket_arrival_harbor_name": "Hvar",
      "ticket_qr_code": "8c1f…;647;Split;Hvar;05.09.2026. 08:00;9d01110a-…;f6a99f5f-…"
    }
  ]
}
```

Only now is the ticket issued, on the seats held by the order. If the hold
(`expires_at`) has passed, the response is `400 Order expired`, no tickets are
issued, and the purchase needs a new order.

**QR code on the ticket:** print **`ticket_qr_code` verbatim, as a QR code** —
this string is what the scanners read at boarding. Do not change it, shorten
it or build it yourself from other fields. Print `ticket_code` next to the QR
as the human-readable ticket number.

If you would rather not build the ticket yourself, download the ready PDF
(`/tickets_pdf`, section 7).

Confirm only after payment has gone through on your side: from that moment the
tickets exist and are charged, and can be undone only by cancellation.

---

### 5. Cancellation

```
POST /cancel_order
Authorization: Bearer <token>

{ "order_uuid": "f0a1…", "control_code": "<sha512>" }
```

```json
{
  "msg": "tickets canceled",
  "return_amount": 50,
  "canceled_tickets": [ … ]
}
```

Without additional fields the whole order is cancelled. Only some tickets:

```json
{
  "order_uuid": "f0a1…",
  "control_code": "<sha512>",
  "tickets": [ { "ticket_uuid": "…" }, { "ticket_uuid": "…" } ]
}
```

Only the tickets of one departure of the order: send `"trip": "<trip_uuid>"`
instead of `tickets`.

The field is called **`tickets`** (plural) and carries **objects** with
`ticket_uuid`. Mind the name: an unrecognised field is ignored, and the
cancellation would then cover the whole order.

`return_amount` is the amount credited to you. A ticket that is already
cancelled is not cancelled again. The order becomes `CANCELED` once its last
ticket is cancelled.

An unconfirmed order (`DRAFT`) has no tickets: cancelling it moves it to
`CANCELED` and releases its seats at once, with `"msg": "order canceled"`,
`return_amount: 0` and an empty `canceled_tickets`.

---

### 6. Trip details

```
POST /trip_details
Authorization: Bearer <token>

{ "trip_uuid": "9d01110a-2c95-44d4-b301-784708d9ff94" }
```

```json
{
  "trip_details": [
    {
      "departure_harbor_id": "HR479",
      "departure_harbor_name": "Split",
      "departure_planed": "05.09.2026. 08:00",
      "departure": "05.09.2026. 08:00",
      "arrival_harbor_id": "HR364",
      "arrival_harbor_name": "Hvar",
      "arrival_planed": "05.09.2026. 09:00",
      "arrival": "05.09.2026. 09:00",
      "harbor_order": 10
    }
  ]
}
```

Returns every harbor on that sailing, in sailing order — for showing
intermediate stops and times. No control code required.

---

### 7. Ticket PDF

```
POST /tickets_pdf
Authorization: Bearer <token>

{ "order_uuid": "f0a1…", "control_code": "<sha512>" }
```

The response is **`application/pdf`** — ready tickets, each on its own A4 page,
with the boarding QR code. You can forward it to the passenger or print it.

- Works for a confirmed order; for `DRAFT` it returns `400 Order not confirmed`.
- Cancelled tickets are not drawn. If all of them are cancelled, the response
  is `404 No active tickets`.
- Errors come as JSON (`{"msg": "…"}`), not as a PDF — check `Content-Type`
  before saving.

---

### 8. Order details

```
POST /order_details
Authorization: Bearer <token>

{ "order_uuid": "f0a1…", "control_code": "<sha512>" }
```

```json
{
  "order_uuid": "f0a1…",
  "order_number": "BW-2026-000123",
  "order_status": "CONFIRMED",
  "total_amount": 50,
  "created_at": "2026-09-01T10:00:00.000Z",
  "confirmed_at": "2026-09-01T10:01:12.000Z",
  "canceled_at": null,
  "expires_at": null,
  "order_items": [ … items as ordered … ],
  "tickets": [ … tickets, same fields as in /confirm_order … ]
}
```

- `order_status`: `DRAFT`, `CONFIRMED` or `CANCELED`.
- `tickets` includes cancelled tickets (`ticket_is_canceled: true`), so a
  partial cancellation is visible. For `DRAFT` it is empty — tickets do not
  exist yet.
- `expires_at`: for `DRAFT`, the moment until which the order holds its seats;
  otherwise `null`.
- Order times (`created_at`, `confirmed_at`, `canceled_at`) are UTC, ISO 8601.
  Departures on tickets keep the `DD.MM.YYYY. HH:mm` format, local time.

Useful when you are not sure whether a confirmation went through (e.g. a lost
connection) — check the status before confirming again.

---

## Errors

| Status | When | Body |
| --- | --- | --- |
| 400 | a field is missing, the control code does not match, or the order is not in the right state | `{"msg": "Invalid control_code"}` |
| 400 | confirmation after the order's hold has expired | `{"msg": "Order expired"}` |
| 401 | no token, expired token, or wrong TID/OTP | `{"msg": "Unauthorized"}` |
| 404 | order or departure does not exist, or is not yours | `{"msg": "Order not found"}` |
| 409 | not enough free seats when the order is placed | `{"msg": "…"}` |
| 429 | too many requests per minute | — |

Another partner's order returns `404`, not `403` — the response must not reveal
whether it exists at all.

---

## Billing

Tickets sold through the API are not paid for one by one. Sales are accumulated
and invoiced **in bulk, on the agreed schedule**, at the prices you receive in
`search_trip`. The settlement shows your `order_number` and the TID of the
terminal the ticket was issued from.

---

## Checklist before going live

- [ ] the key `k` stays on your server and is never sent in a request
- [ ] the token is cached for 24 hours, not fetched on every call
- [ ] control code fields follow exactly the prescribed order
- [ ] `order_uuid` from the response is stored with the order
- [ ] confirmation happens only after successful payment on your side
- [ ] amounts in the control code use the shortest form (`50`, `12.5`)
- [ ] a `409` on order is shown to the buyer as "no seats left"
- [ ] confirmation arrives before `expires_at`; an abandoned purchase is cancelled with `/cancel_order`
- [ ] the QR code on the ticket carries `ticket_qr_code` verbatim (or `/tickets_pdf` is used)
- [ ] `ticket_code` is on the ticket as a readable number
- [ ] partial cancellation sends `tickets` (plural) with objects
- [ ] an empty `trips` is shown as "no departure", not as an error

---

For credentials, price list changes, or moving to the production address,
contact support.
