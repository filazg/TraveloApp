# TraveloAPP Web Page API

## Manual for website developers

The interface a website uses to fetch harbors, departures with prices,
notices and sales points, and to send visitors on to ticket sales.

**VERSION 1.2 · ISSUED 27 NOVEMBER 2026**

---

## What's new in 1.2

Paths, request bodies and the key are the same as in 1.1. A website built
against 1.1 keeps working.

- **Notices** can now also come from the dispatch service and from captains,
  not only from sailing management. Notices about a cancelled or rescheduled
  departure arrive as `urgent` and disappear on their own at departure time. A
  new notice appears on the website no more than one minute after it is
  published.
- **Departures:** this manual now describes fields the response already
  returned but 1.1 did not mention (`time_table_uuid`,
  `departure_harbor_order`, `line_uuid`, and `id` and `seop_type` in the
  price). It also describes the ordering of departures and fare types, fare
  types not sold online, and how sales close before departure.
- **A rescheduled departure** is found under its new date. If it was moved to
  another day, it is returned under that day.
- **Harbors** also return an `is_active` field. Only active harbors are listed.
- **Errors:** the description is corrected. A server error arrives with HTTP
  status 200 and `"status": 500` in the body, and an invalid departure search
  returns an empty list instead of 400.
- **Calling from the browser (CORS):** clarified that an allowed domain only
  applies to `/web_page_redirect`.
- This manual is available in Croatian at `/web_page_documentations` and in
  English at `/web_page_documentations?lang=en`.

---

## Before you start

**Base URL** (test):

```
https://bookingtest.krilo.hr/web_sale
```

For production only the domain changes. Paths and request bodies stay the
same.

**Key.** Every request must carry an `x-api-key` header with the key we give
you. The key belongs to one user and we can revoke it without affecting
others, so do not pass it on.

```
x-api-key: <your-key>
```

**Where to call from.** The key must not end up in the browser, because anyone
opening the page would see it in the network traffic. Call from your own
server and pass the data on to the page. The browser may call only
`/web_page_redirect`, and only after you send us your website's domain so we
can add it to the allowed list (CORS). For all other endpoints the browser
rejects the response from any external domain.

**Rate limit.** 30 requests per minute per IP address, counted across all
endpoints together. Harbors, notices and sales points rarely change, so cache
the response for a few minutes instead of fetching it on every page view. We
also cache notices for one minute, so fetching them more often brings nothing
new.

**Format.** POST requests send `Content-Type: application/json`. Dates in
requests are always `YYYY-MM-DD`. Departure times in responses are local
Croatian time in the form `DD.MM.YYYY. HH:mm`.

---

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/web_page_harbors` | list of harbors |
| POST | `/web_page_search_trips` | departures and prices for a route and date |
| GET | `/web_page_info` | notices to show on the website |
| POST | `/web_page_redirect` | URL for sending the visitor to ticket sales |
| GET | `/web_page_business_premises` | sales points |
| GET | `/web_page_documentations` | this manual as PDF (`?lang=en` for English) |

---

### 1. Harbors

```
GET /web_sale/web_page_harbors
x-api-key: <your-key>
```

```json
{
  "harbors": [
    {
      "uuid": "843436c0-8d15-4060-8c1f-c04a7956f99b",
      "name": "Split",
      "code": "HR479",
      "longitude": null,
      "latitude": null,
      "city": null,
      "region_uuid": "0eb249b6-e564-4a68-a231-bef9654c96f8",
      "country": null,
      "is_active": true
    }
  ]
}
```

In all further calls a harbor is identified by **`code`** (`HR479`), not by
`uuid` or name. The name can change, the code does not.

Only active harbors are listed. If a harbor disappears from the list, remove
it from the selection on your website too.

---

### 2. Departures and prices

```
POST /web_sale/web_page_search_trips
Content-Type: application/json
x-api-key: <your-key>

{
  "travel_from_code": "HR479",
  "travel_to_code": "HR364",
  "travel_date": "2026-12-05"
}
```

```json
{
  "status": 200,
  "trips": [
    {
      "id": 1702,
      "uuid": "9d01110a-2c95-44d4-b301-784708d9ff94",
      "time_table_uuid": "3b8f0f8e-6a52-4c39-9d0e-2f1c1b7d5a10",
      "departure": "05.12.2026. 08:00",
      "actual_departure": "05.12.2026. 08:00",
      "arrival": "05.12.2026. 09:00",
      "actual_arrival": "05.12.2026. 09:00",
      "departure_harbor_order": 1,
      "departure_harbor_id": "HR479",
      "departure_harbor_name": "Split",
      "arrival_harbor_id": "HR364",
      "arrival_harbor_name": "Hvar",
      "line_uuid": "a7c2d4e1-0b3f-4f8a-9c61-5e2d7b8a9f03",
      "line_code": "647",
      "line_name": "Split – Milna – Hvar – Korčula – Pomena – Dubrovnik",
      "prices": [
        {
          "id": 5120,
          "ticket_type_uuid": "f6a99f5f-174d-4f00-a38b-f3e79dfc91a0",
          "ticket_type_name": "Redovna",
          "price": "25",
          "is_island": false,
          "seop_type": null,
          "vat_base": "18.8",
          "vat": "4.7",
          "harbor_tax": "1.5",
          "description": null
        }
      ]
    }
  ]
}
```

**Departure fields**

| Field | Meaning |
| --- | --- |
| `uuid` | identifier of the departure on this route |
| `departure`, `arrival` | scheduled departure and arrival time, per the sailing timetable |
| `actual_departure`, `actual_arrival` | actual time; differs from the scheduled time when the departure is rescheduled |
| `departure_harbor_id`, `arrival_harbor_id` | harbor codes, the same as `code` in the harbor list |
| `departure_harbor_order` | position of the departure harbor on the line (1 = first harbor) |
| `line_code`, `line_name` | line number and name for display |
| `time_table_uuid`, `line_uuid` | internal identifiers of the timetable and line; not needed for display |
| `prices` | fare types with prices, described below |

**Price fields**

| Field | Meaning |
| --- | --- |
| `ticket_type_name` | fare type name for display (in Croatian) |
| `price` | final price in euros, including VAT and harbor tax |
| `vat_base`, `vat`, `harbor_tax` | breakdown of the same price, not additions to it |
| `is_island` | `true` = discounted island fare |
| `description` | fare type description if there is one, otherwise `null` |
| `id`, `ticket_type_uuid`, `seop_type` | internal identifiers (`seop_type` is the fare type code in the island card system, otherwise `null`); not needed for display |

What to know about the response:

- **Show `actual_departure`, not `departure`.** When a departure is
  rescheduled, `departure` keeps the scheduled time. It helps to mark the
  departure as rescheduled next to the new time.
- **The search uses the actual date.** A departure moved to another day is
  returned under the new day and no longer under the old one.
- **Departures are sorted by actual departure time**, and fare types in the
  order set on the sailing timetable. Keep that order on your website.
- **The price is final.** `vat_base`, `vat` and `harbor_tax` only break the
  amount down and are not added to it.
- **Do not offer the discounted island fare (`is_island: true`) publicly.** It
  requires an island card check, which happens in ticket sales.
- **Fare types not sold online are not returned**, for example the staff
  ticket.
- **Cancelled departures are not returned.** Neither are departures whose
  sales have closed; sales close 10 minutes before the actual departure. The
  list always contains what can be bought at that moment.
- **An empty `trips`** means there is no departure on that route that day that
  can be bought. It is not an error.
- **The number of free seats is not returned.** Availability is checked at
  purchase.
- **An invalid request returns an empty `trips`.** This happens when a harbor
  is missing or the date is not in `YYYY-MM-DD` form. Watch the format, since
  an empty list otherwise looks like "no departures".

---

### 3. Notices

```
GET /web_sale/web_page_info
x-api-key: <your-key>
```

```json
{
  "status": 200,
  "informations": [
    {
      "uuid": "125046da-8662-41c0-a3ec-9d9280c9e5a9",
      "title": "Otkazan polazak Split → Hvar",
      "text": "Polazak Split → Hvar (linija 647) 05.12.2026. u 15:00 je otkazan. Ispričavamo se na neugodnosti.",
      "severity": "urgent",
      "valid_from": null,
      "valid_to": "2026-12-05T14:00:00.000Z"
    }
  ]
}
```

Our staff write the notices and the website only displays them. They can come
from sailing management, the dispatch service or captains, and the website
displays them all the same way. **Only notices valid right now are returned.**
We calculate the display period, so you do not need to check it again. An
empty list means there is nothing to show; in that case hide the notice block.

Notices are written in Croatian and returned as written.

**The newest notice comes first.** A new or edited notice appears on the
website no more than one minute after it is published.

`severity` tells you how serious the notice is, so choose the display by it:

| Value | Meaning | Suggested display |
| --- | --- | --- |
| `info` | notice | neutral bar |
| `warning` | warning | yellow bar |
| `urgent` | urgent | red bar, at the top of the page |

Notices from the dispatch service about a cancelled or rescheduled departure
are always `urgent`. They disappear on their own at departure time, or at the
new departure time for a rescheduled departure.

`valid_from` and `valid_to` are for information only. They are in UTC
(ISO 8601), and `null` means no limit. If you want to show how long a notice
is valid, convert the time to local time.

The text is plain text without HTML. Output it as text, not as HTML. Line
breaks (`\n`) are intentional.

---

### 4. Sending the visitor to ticket sales

```
POST /web_sale/web_page_redirect
Content-Type: application/json
x-api-key: <your-key>

{
  "travel_from_code": "HR479",
  "travel_to_code": "HR364",
  "travel_date": "2026-12-05"
}
```

```json
{
  "redirectUrl": "https://webbookingtest.krilo.hr/?from=HR479&to=HR364&date=2026-12-05&partner=web"
}
```

Redirect the visitor to the returned URL. Ticket sales open with the **search
already filled in** and the departures for that day loaded, so the traveller
only picks a departure.

Do not build the URL yourself. It contains the tag that tells us in ticket
sales where the visitor came from, and the sales domain differs between test
and production.

This is the only endpoint that validates the request body. An invalid body
gets a 400, as described under Errors.

---

### 5. Sales points

```
GET /web_sale/web_page_business_premises
x-api-key: <your-key>
```

```json
{
  "business_premises": [
    {
      "name": "Split 1",
      "type": "POSL",
      "address": null,
      "postal_code": null,
      "town": null,
      "country": null,
      "working_time": null
    }
  ]
}
```

Used for a sales points page. Only active sales points are listed. Fields that
are not filled in come as `null`, so print only those that have a value.

---

### 6. Manual

```
GET /web_sale/web_page_documentations
GET /web_sale/web_page_documentations?lang=en
x-api-key: <your-key>
```

Returns this manual as PDF (`application/pdf`), in Croatian, or in English
with `?lang=en`. The URL stays the same with each new edition of the manual.

---

## Errors

| HTTP status | When | Body |
| --- | --- | --- |
| 401 | no `x-api-key` header | `{"error": "Missing x-api-key header"}` |
| 403 | key not recognised | `{"error": "Unauthorized partner"}` |
| 429 | too many requests in a minute | `{"error": "Too many requests. Try again in a minute."}` |
| 400 | `/web_page_redirect` only: invalid body | `{"error": "Invalid payload"}`, `{"error": "travel_from_code and travel_to_code are required"}` or `{"error": "travel_date must be in YYYY-MM-DD format"}` |
| 200 | error on our server | `{"status": 500}` |

**A server error arrives with HTTP status 200.** So besides the HTTP status,
check that the response contains the expected list (`harbors`, `trips`,
`informations`, `business_premises`). If it is missing, treat it as an error,
not as an empty list.

On 429, wait and retry, but do not retry in a loop. If the server does not
respond or returns an error, show the page without that section. Notices and
the departure list are no reason for the website to stop working.

---

## Checklist before going live

- [ ] the key is on the server, not in the page code
- [ ] harbors are looked up by `code`
- [ ] `actual_departure` is shown, not `departure`
- [ ] an empty `trips` shows "no departures", not an error
- [ ] the date is sent as `YYYY-MM-DD`
- [ ] a response without the expected list is treated as an error
- [ ] notices are displayed by `severity`, and an empty list hides the block
- [ ] notice text is output as text, not as HTML
- [ ] the visitor is sent to `redirectUrl` from the response, not to a hand-built URL
- [ ] responses are cached for a few minutes, because of the 30 requests per minute limit

---

For a key, an allowed domain or moving to the production URL, contact
support.
