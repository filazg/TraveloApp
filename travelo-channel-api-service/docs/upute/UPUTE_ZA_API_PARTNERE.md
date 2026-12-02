# TraveloAPP Partner API

## Upute za partnere

Sučelje kojim partner pretražuje polaske, rezervira i potvrđuje karte u svoje
ime, te ih po potrebi stornira.

**VERZIJA 1.07 · IZDANJE 2.12.2026.**

---

## Što je novo u 1.07

- Mjesta se zauzimaju pri **narudžbi**: nema li ih dovoljno, `409` vraća
  `/order` i narudžba se ne stvara.
- Narudžba drži mjesta **10 minuta** (`expires_at` u odgovoru na `/order` i u
  `/order_details`). Nepotvrđena se tada sama otkazuje i mjesta se vraćaju;
  kasna potvrda vraća `400 Order expired`.
- `/cancel_order` otkazuje i nepotvrđenu narudžbu i odmah vraća njezina mjesta.
- Kontrolni kod za `/order_details` i `/tickets_pdf` može se računati i kao
  `k` + `order_uuid`, bez iznosa narudžbe.

Postojeći pozivi i polja nisu mijenjani. Integracija na 1.06 radi i dalje;
razlika je da se nedostatak mjesta sada javlja već na `/order`, a potvrda mora
stići unutar 10 minuta od narudžbe.

## Što je novo u 1.06

- **`ticket_qr_code`** uz svaku kartu u `/confirm_order`, `/cancel_order` i
  `/order_details` — sadržaj QR koda koji se ispisuje na kartu.
- **`POST /tickets_pdf`** — PDF karata potvrđene narudžbe.
- **`POST /order_details`** — stanje narudžbe i sve njezine karte.
- Storno samo karata jednog polaska (`trip`).
- Pojašnjeno kako se iznosi zapisuju u kontrolnom kodu.

Postojeći pozivi i polja nisu mijenjani — integracija na 1.05 radi i dalje.

---

## Prije početka

**Osnovnu adresu** — zasebnu za test i za produkciju — dobivaš uz pristupne
podatke. Sve putanje u ovim uputama nadovezuju se na nju:

```
<osnovna-adresa>/auth/api_sales_login
<osnovna-adresa>/search_trip
...
```

Između testa i produkcije mijenja se samo adresa; tijela zahtjeva i izračun
kontrolnog koda ostaju isti.

**Što dobivaš od nas:**

| Podatak | Čemu služi |
| --- | --- |
| `TID` | oznaka tvog terminala |
| `OTP` | lozinka za prijavu |
| `k` | tajni ključ za kontrolni kod — ne šalje se ni u jednom zahtjevu |

Ključ `k` nikad ne putuje mrežom. Njime se **potpisuju** zahtjevi, pa ga drži
na svom poslužitelju; tko ga ima, može naručivati u tvoje ime.

**Ograničenja:** prijava 10 zahtjeva u minuti, ostali pozivi 120 u minuti po IP
adresi.

**Format:** `Content-Type: application/json`. Datum je `YYYY-MM-DD`.

---

## Prijava

```
POST /auth/api_sales_login
Content-Type: application/json

{ "tid": "SABOOK001", "otp": "<tvoj-otp>" }
```

```json
{ "msg": "token created", "token": "eyJhbGciOiJIUzI1NiIsInR5cCI6..." }
```

Token vrijedi **24 sata** i ide u zaglavlju svakog daljnjeg zahtjeva:

```
Authorization: Bearer <token>
```

Istekao ili neispravan token vraća `401`. Prijavi se ponovno; nemoj se
prijavljivati pri svakom pozivu.

---

## Kontrolni kod

Zahtjevi koji nose novac ili stvaraju obvezu potpisuju se poljem
`control_code`. Kod je **SHA512 heksadecimalno**, računat nad ključem `k` i
vrijednostima polja **točno ovim redoslijedom**:

| Endpoint | Što se spaja |
| --- | --- |
| `/search_trip` | `k` + `travel_from` + `travel_date` + `travel_to` |
| `/order` | `k` + `order_number` + broj redaka u `order_items` + zbroj `total_item_price` |
| `/confirm_order` | `k` + `order_uuid` + `order_number` + `total_amount` |
| `/cancel_order` | `k` + `order_uuid` + `order_number` + `total_amount` |
| `/order_details` | `k` + `order_uuid` + `order_number` + `total_amount`, ili `k` + `order_uuid` |
| `/tickets_pdf` | `k` + `order_uuid` + `order_number` + `total_amount`, ili `k` + `order_uuid` |

Brojevi se spajaju bez razmaka i razdjelnika, u **najkraćem decimalnom
zapisu**: bez nula na kraju i bez decimalne točke kad je iznos cijeli.

| Iznos | U kodu |
| --- | --- |
| 50 | `50` |
| 50,00 | `50` |
| 12,50 | `12.5` |
| 7,25 | `7.25` |

`50.00` ili `12.50` u kodu daju `400 Invalid control_code`. Zbroj iznosa
zaokruži na dvije decimale prije zapisivanja, da se izbjegne ostatak
računanja s decimalnim brojevima (`12.299999999999999` umjesto `12.3`).

Broj stavaka za `/order` je broj **redaka** u `order_items`, a ne zbroj
vrijednosti `quantity`.

`total_amount` za potvrdu, storno, podatke o narudžbi i PDF je zbroj
`total_item_price` po recima narudžbe, zaokružen na dvije decimale. Vraća ga
odgovor na `/order`, pa ga ne moraš sam računati.

Razrađeni primjer — narudžba `110400` s dva retka (Redovna, količina 3,
`total_item_price` 63,72; Djeca 3-12, količina 1, `total_item_price` 13,27):

| Endpoint | Tekst koji se hashira |
| --- | --- |
| `/order` | `k` + `110400` + `2` + `76.99` |
| `/confirm_order`, `/cancel_order` | `k` + `order_uuid` + `110400` + `76.99` |

Kod potvrde, storna, podataka o narudžbi i PDF-a `order_number` i
`total_amount` **ne šalješ** — uzimamo ih
s narudžbe kod nas, a ti ih u kod uvrštavaš iz odgovora koji si dobio pri
kreiranju narudžbe. Tako se kod ne može složiti nad iznosom koji nije naš.

Za podatke o narudžbi i PDF prihvaća se i kraći oblik `k` + `order_uuid`, pa
narudžbu možeš dohvatiti i kasnije bez čuvanja iznosa. Oba oblika vrijede;
koristi koji ti odgovara.

Primjer (Node.js):

```js
const crypto = require("crypto");

const control_code = crypto
    .createHash("sha512")
    .update(k + "HR479" + "2026-09-05" + "HR364")
    .digest("hex");
```

Ne slaže li se kod, odgovor je `400 Invalid control_code`.

---

## Tijek prodaje

Narudžba prolazi tri stanja:

```
/order            ->  DRAFT       narudžba zapisana, mjesta zauzeta na 10 minuta, karata još nema
/confirm_order    ->  CONFIRMED   mjesta zauzeta, karte izdane
/cancel_order     ->  CANCELED    sve karte stornirane, mjesta vraćena
```

Slobodna mjesta provjeravaju se pri **narudžbi**: nema li ih dovoljno,
`/order` vraća `409` i narudžba se ne stvara. Uspješna narudžba **drži mjesta
10 minuta** (do `expires_at` iz odgovora). Ne stigne li potvrda do tada,
narudžba se sama otkazuje (`CANCELED`) i mjesta se vraćaju u slobodna; potvrda
tada vraća `400 Order expired`. Nepotvrđenu narudžbu možeš i sam otkazati
pozivom `/cancel_order` — mjesta se vraćaju odmah.

---

### 1. Luke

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

U svim daljnjim pozivima luku identificira **`harbor_code`**.

---

### 2. Pretraga polazaka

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

- `trip_uuid` je ono što se šalje u narudžbu.
- **Cijena je tvoja nabavna cijena**, ona po kojoj ti fakturiramo — ne cijena
  koju naplaćuješ putniku. Ovisno o dogovoru šalje se s PDV-om ili bez njega;
  lučka pristojba je uvijek uključena.
- `capacity` je informativan. Mjesta se jamče tek uspješnom potvrdom
  narudžbe.
- **Polasci kojima je vrijeme prošlo se ne vraćaju.** Prazan `trips` znači da
  na toj relaciji tog dana nema polaska — nije greška.

---

### 3. Narudžba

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

`expires_at` (UTC, ISO 8601) je trenutak do kojeg narudžba drži mjesta;
potvrdi je prije njega.

`order_number` je **tvoj** broj narudžbe; po njemu se poslije prepoznaje na
obračunu. `total_amount` je iznos narudžbe zaokružen na dvije decimale — taj
broj ulazi u kontrolni kod za potvrdu, storno, podatke o narudžbi i PDF. `order_uuid` je naš — čuvaj ga, treba za potvrdu, storno, podatke o
narudžbi i PDF karata.

---

### 4. Potvrda narudžbe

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

Tek je ovime karta izdana, na mjestima zauzetima pri narudžbi. Je li rok
(`expires_at`) prošao, odgovor je `400 Order expired`, karte se ne izdaju, a
za istu kupnju treba poslati novu narudžbu.

**QR kod na karti:** ispiši **`ticket_qr_code` doslovno, kao QR kod** — taj
niz čitaju skeneri pri ukrcaju. Ne mijenjaj ga, ne skraćuj i ne slaži sam od
drugih polja. `ticket_code` ispiši kao čitljiv broj karte uz QR.

Ne želiš li sam slagati kartu, preuzmi gotov PDF (`/tickets_pdf`, točka 7).

Potvrdu radi tek kad je plaćanje kod tebe prošlo: nakon nje karte postoje i
naplaćuju se, a poništavaju se samo stornom.

---

### 5. Storno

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

Bez dodatnih polja stornira se cijela narudžba. Samo dio karata:

```json
{
  "order_uuid": "f0a1…",
  "control_code": "<sha512>",
  "tickets": [ { "ticket_uuid": "…" }, { "ticket_uuid": "…" } ]
}
```

Samo karte jednog polaska narudžbe: pošalji `"trip": "<trip_uuid>"` umjesto
`tickets`.

Polje se zove **`tickets`** (množina) i nosi **objekte** s `ticket_uuid`.
Pazi na naziv: polje koje ne prepoznamo zanemaruje se, pa bi storno tada
zahvatio cijelu narudžbu.

`return_amount` je iznos koji ti se odobrava. Već stornirana karta ne stornira
se drugi put. Narudžba prelazi u `CANCELED` kad joj je stornirana i posljednja
karta.

Nepotvrđena narudžba (`DRAFT`) nema karata: otkaz je prebacuje u `CANCELED` i
odmah vraća zauzeta mjesta, uz `"msg": "order canceled"`, `return_amount: 0` i
prazan `canceled_tickets`.

---

### 6. Detalji putovanja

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

Vraća sve luke tog polaska po redu plovidbe — za prikaz međuluka i vremena.
Ne traži kontrolni kod.

---

### 7. PDF karata

```
POST /tickets_pdf
Authorization: Bearer <token>

{ "order_uuid": "f0a1…", "control_code": "<sha512>" }
```

Odgovor je **`application/pdf`** — gotove karte, svaka na svojoj A4 stranici,
s QR kodom za ukrcaj. Možeš ga proslijediti putniku ili ispisati.

- Radi za potvrđenu narudžbu; za `DRAFT` vraća `400 Order not confirmed`.
- Stornirane karte se ne crtaju. Ako su stornirane sve, odgovor je
  `404 No active tickets`.
- Greška stiže kao JSON (`{"msg": "…"}`), ne kao PDF — provjeri
  `Content-Type` prije spremanja.

---

### 8. Podaci o narudžbi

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
  "order_items": [ … stavke kako su naručene … ],
  "tickets": [ … karte, ista polja kao u /confirm_order … ]
}
```

- `order_status`: `DRAFT`, `CONFIRMED` ili `CANCELED`.
- `tickets` sadrži i stornirane karte (`ticket_is_canceled: true`), pa se vidi
  i djelomičan storno. Za `DRAFT` je prazan — karte još ne postoje.
- `expires_at`: za `DRAFT` trenutak do kojeg narudžba drži mjesta, inače `null`.
- Vremena narudžbe (`created_at`, `confirmed_at`, `canceled_at`) su u UTC-u,
  ISO 8601. Polasci na kartama ostaju u zapisu `DD.MM.YYYY. HH:mm`, lokalno
  vrijeme.

Korisno kad nisi siguran je li potvrda prošla (npr. prekid veze) — prije
ponovne potvrde provjeri stanje.

---

## Greške

| Status | Kada | Tijelo |
| --- | --- | --- |
| 400 | nedostaje polje, kontrolni kod ne odgovara ili narudžba nije u odgovarajućem stanju | `{"msg": "Invalid control_code"}` |
| 400 | potvrda nakon isteka roka narudžbe | `{"msg": "Order expired"}` |
| 401 | nema tokena, token istekao ili krivi TID/OTP | `{"msg": "Unauthorized"}` |
| 404 | narudžba ili polazak ne postoji, ili nije tvoj | `{"msg": "Order not found"}` |
| 409 | pri narudžbi nema dovoljno slobodnih mjesta | `{"msg": "…"}` |
| 429 | previše zahtjeva u minuti | — |

Tuđa narudžba vraća `404`, ne `403` — po odgovoru se ne može doznati postoji
li uopće.

---

## Naplata

Karte prodane preko API-ja ne plaćaju se pojedinačno. Prodaja se skuplja i
fakturira **zbirno, po dogovorenoj dinamici**, po cijenama koje dobivaš u
`search_trip`. Na obračunu se vidi tvoj `order_number` i TID terminala s kojeg
je karta izdana.

---

## Provjera prije puštanja u rad

- [ ] ključ `k` stoji na poslužitelju i ne šalje se ni u jednom zahtjevu
- [ ] token se pamti 24 sata, ne dohvaća se pri svakom pozivu
- [ ] polja u kontrolnom kodu idu točno propisanim redoslijedom
- [ ] `order_uuid` iz odgovora se čuva uz narudžbu
- [ ] potvrda ide tek nakon uspješne naplate kod tebe
- [ ] iznosi u kontrolnom kodu su u najkraćem zapisu (`50`, `12.5`)
- [ ] `409` pri narudžbi javlja se kupcu kao „mjesta više nema”
- [ ] potvrda stiže prije `expires_at`; nedovršena kupnja otkazuje se s `/cancel_order`
- [ ] QR kod na karti nosi `ticket_qr_code` doslovno (ili se koristi `/tickets_pdf`)
- [ ] `ticket_code` je na karti kao čitljiv broj
- [ ] storno dijela karata šalje `tickets` (množina) s objektima
- [ ] prazan `trips` prikazuje se kao „nema polaska", ne kao greška

---

Za pristupne podatke, promjenu cjenika ili prelazak na produkcijsku adresu
javi se podršci.
