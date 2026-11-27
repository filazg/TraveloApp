# TraveloAPP Web Page API

## Upute za izrađivača web stranice

Sučelje kojim web stranica dohvaća luke, polaske s cijenama, obavijesti i
prodajna mjesta te posjetitelja šalje u prodaju karata.

**VERZIJA 1.2 · IZDANJE 27.11.2026.**

---

## Što je novo u 1.2

Putanje, tijela zahtjeva i ključ ostaju isti kao u 1.1. Stranica koja radi po
1.1 radi i dalje.

- **Obavijesti** sada mogu doći i iz dispečerske službe i od kapetana, ne samo
  iz uprave plovidbe. Kod otkaza ili pomaka polaska stižu kao `urgent` i same
  nestaju u vrijeme polaska. Nova obavijest vidi se na stranici najkasnije
  minutu nakon objave.
- **Polasci:** opisana su polja koja odgovor već vraća, a 1.1 ih nije
  spominjala (`time_table_uuid`, `departure_harbor_order`, `line_uuid`, `id` i
  `seop_type` u cijeni). Uz to su opisani poredak polazaka i vrsta karata,
  vrste karata koje se ne prodaju na webu i zatvaranje prodaje prije polaska.
- **Pomaknut polazak** traži se po novom datumu: ako je pomaknut na drugi dan,
  vraća se pod tim danom.
- **Luke** vraćaju i polje `is_active`. Na popisu su samo aktivne luke.
- **Greške:** ispravljen je opis. Greška poslužitelja dolazi sa statusom HTTP
  200 i `"status": 500` u tijelu, a neispravan upit za polaske vraća prazan
  popis umjesto 400.
- **Poziv iz preglednika (CORS):** pojašnjeno je da se dopuštena domena odnosi
  samo na `/web_page_redirect`.
- Upute postoje i na engleskom, kao `/web_page_documentations?lang=en`.

---

## Prije početka

**Osnovna adresa** (test):

```
https://bookingtest.krilo.hr/web_sale
```

Za produkciju se mijenja samo domena. Putanje i tijela zahtjeva ostaju isti.

**Ključ.** Svaki zahtjev mora imati zaglavlje `x-api-key` s ključem koji
dobiješ od nas. Ključ je vezan uz jednog korisnika i možemo ga povući bez
utjecaja na ostale, zato ga nemoj dijeliti dalje.

```
x-api-key: <tvoj-kljuc>
```

**Odakle zvati.** Ključ ne smije završiti u pregledniku, jer bi ga svatko tko
otvori stranicu vidio u mrežnom prometu. Zovi sa svog poslužitelja i podatke
proslijedi stranici. Preglednik smije zvati samo `/web_page_redirect`, i to tek
kad nam javiš domenu stranice pa je upišemo među dopuštene (CORS). Za ostale
endpointe preglednik odbija odgovor s bilo koje vanjske domene.

**Ograničenje.** Dopušteno je 30 zahtjeva u minuti po IP adresi, zajedno za sve
endpointe. Luke, obavijesti i prodajna mjesta rijetko se mijenjaju, zato
zapamti odgovor na nekoliko minuta umjesto da ih dohvaćaš pri svakom otvaranju
stranice. Obavijesti i mi pamtimo minutu, pa češće dohvaćanje ne donosi ništa
novo.

**Format.** POST zahtjevi šalju `Content-Type: application/json`. Datum u
zahtjevu je uvijek `YYYY-MM-DD`, a vremena polazaka u odgovoru su lokalno
hrvatsko vrijeme u obliku `DD.MM.YYYY. HH:mm`.

---

## Endpointi

| Metoda | Putanja | Čemu služi |
| --- | --- | --- |
| GET | `/web_page_harbors` | popis luka |
| POST | `/web_page_search_trips` | polasci i cijene za relaciju i datum |
| GET | `/web_page_info` | obavijesti za prikaz na stranici |
| POST | `/web_page_redirect` | adresa za slanje posjetitelja u prodaju |
| GET | `/web_page_business_premises` | prodajna mjesta |
| GET | `/web_page_documentations` | ove upute u PDF-u (`?lang=en` za engleske) |

---

### 1. Luke

```
GET /web_sale/web_page_harbors
x-api-key: <tvoj-kljuc>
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

U svim daljnjim pozivima luku označava **`code`** (`HR479`), ne `uuid` ni
naziv. Naziv se može promijeniti, a šifra ostaje ista.

Na popisu su samo aktivne luke. Ako luka nestane s popisa, ukloni je i iz
izbornika na stranici.

---

### 2. Polasci i cijene

```
POST /web_sale/web_page_search_trips
Content-Type: application/json
x-api-key: <tvoj-kljuc>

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

**Polja polaska**

| Polje | Značenje |
| --- | --- |
| `uuid` | oznaka polaska na toj relaciji |
| `departure`, `arrival` | planirano vrijeme polaska i dolaska, po plovidbenom redu |
| `actual_departure`, `actual_arrival` | stvarno vrijeme; razlikuje se od planiranog kad je polazak pomaknut |
| `departure_harbor_id`, `arrival_harbor_id` | šifre luka, iste kao `code` iz popisa luka |
| `departure_harbor_order` | redni broj polazne luke na liniji (1 = prva luka) |
| `line_code`, `line_name` | broj i naziv linije za prikaz |
| `time_table_uuid`, `line_uuid` | interne oznake plovidbenog reda i linije; za prikaz ih ne trebaš |
| `prices` | vrste karata s cijenama, opisane u nastavku |

**Polja cijene**

| Polje | Značenje |
| --- | --- |
| `ticket_type_name` | naziv vrste karte za prikaz |
| `price` | konačna cijena u eurima, s PDV-om i lučkom pristojbom |
| `vat_base`, `vat`, `harbor_tax` | razrada iste cijene, ne dodaci na nju |
| `is_island` | `true` = povlaštena otočna karta |
| `description` | opis vrste karte ako postoji, inače `null` |
| `id`, `ticket_type_uuid`, `seop_type` | interne oznake (`seop_type` je oznaka vrste karte u sustavu otočnih iskaznica, inače `null`); za prikaz ih ne trebaš |

Što treba znati o odgovoru:

- **Prikazuj `actual_departure`, ne `departure`.** Kad je polazak pomaknut,
  `departure` ostaje planirano vrijeme. Dobro je uz novo vrijeme naznačiti i da
  je polazak pomaknut.
- **Pretraga ide po stvarnom datumu.** Polazak pomaknut na drugi dan vraća se
  pod novim danom, a pod starim ga više nema.
- **Polasci su poredani po stvarnom vremenu polaska**, a vrste karata redom
  koji je zadan na plovidbenom redu. Taj redoslijed zadrži i na stranici.
- **Cijena je konačna.** `vat_base`, `vat` i `harbor_tax` samo razlažu iznos
  i ne zbrajaju se na njega.
- **Povlaštenu otočnu kartu (`is_island: true`) ne nudi javno.** Za nju treba
  provjeriti otočnu iskaznicu, što se radi u prodaji.
- **Vrste karata koje se ne prodaju na webu ne vraćaju se**, npr. djelatna
  karta.
- **Otkazani polasci se ne vraćaju.** Ne vraćaju se ni polasci kojima je
  prodaja zatvorena, a prodaja se zatvara 10 minuta prije stvarnog polaska.
  Popis uvijek sadrži ono što se u tom trenutku može kupiti.
- **Prazan `trips`** znači da tog dana na toj relaciji nema polaska koji se
  može kupiti. To nije greška.
- **Broj slobodnih mjesta se ne vraća.** Raspoloživost se provjerava pri
  kupnji.
- **Ako je upit neispravan, `trips` je prazan.** To se događa kad nedostaje
  luka ili datum nije u obliku `YYYY-MM-DD`. Pazi na format, jer prazan popis
  inače izgleda kao „nema polaska".

---

### 3. Obavijesti

```
GET /web_sale/web_page_info
x-api-key: <tvoj-kljuc>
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

Obavijesti pišu naše službe, a stranica ih samo prikazuje. Mogu doći iz uprave
plovidbe, iz dispečerske službe ili od kapetana, ali stranica ih prikazuje sve
na isti način. **Vraćaju se samo obavijesti koje trenutno vrijede.** Razdoblje
prikaza računamo mi, pa ga ne trebaš ponovno provjeravati. Prazan popis znači
da nema ničega za prikazati. Tada blok obavijesti ne prikazuj.

**Najnovija obavijest je prva.** Nova ili izmijenjena obavijest na stranici se
vidi najkasnije minutu nakon objave.

`severity` govori koliko je obavijest ozbiljna, pa po njemu odaberi prikaz:

| Vrijednost | Značenje | Prijedlog prikaza |
| --- | --- | --- |
| `info` | obavijest | neutralna traka |
| `warning` | upozorenje | žuta traka |
| `urgent` | hitno | crvena traka, na vrhu stranice |

Obavijesti o otkazu ili pomaku polaska iz dispečerske službe uvijek su
`urgent`. Nestaju same u vrijeme polaska, a kod pomaka u novo vrijeme polaska.

`valid_from` i `valid_to` služe samo za informaciju. Vrijeme je u UTC-u (ISO
8601), a `null` znači da granice nema. Ako uz obavijest želiš ispisati do kada
vrijedi, pretvori ga u lokalno vrijeme.

Tekst je običan tekst bez HTML-a. Ispiši ga kao tekst, ne kao HTML. Prijelomi
reda (`\n`) su namjerni.

---

### 4. Slanje posjetitelja u prodaju

```
POST /web_sale/web_page_redirect
Content-Type: application/json
x-api-key: <tvoj-kljuc>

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

Preusmjeri posjetitelja na dobivenu adresu. Prodaja se otvara s **već
popunjenom pretragom** i polascima za taj dan, pa putnik samo odabere polazak.

Adresu nemoj sastavljati sam. U njoj je oznaka po kojoj u prodaji vidimo
odakle je posjetitelj došao, a domena prodaje razlikuje se na testu i u
produkciji.

Ovo je jedini endpoint koji provjerava tijelo zahtjeva. Na neispravno tijelo
odgovara s 400, kako je opisano u odjeljku Greške.

---

### 5. Prodajna mjesta

```
GET /web_sale/web_page_business_premises
x-api-key: <tvoj-kljuc>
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

Koristi se za stranicu s prodajnim mjestima. Na popisu su samo aktivna. Polja
koja nisu popunjena dolaze kao `null`, zato ispisuj samo ona s vrijednošću.

---

### 6. Upute

```
GET /web_sale/web_page_documentations
GET /web_sale/web_page_documentations?lang=en
x-api-key: <tvoj-kljuc>
```

Vraća ove upute kao PDF (`application/pdf`), na hrvatskom ili na engleskom uz
`?lang=en`. Adresa se ne mijenja s novim izdanjem uputa.

---

## Greške

| HTTP status | Kada | Tijelo |
| --- | --- | --- |
| 401 | nema zaglavlja `x-api-key` | `{"error": "Missing x-api-key header"}` |
| 403 | ključ nije prepoznat | `{"error": "Unauthorized partner"}` |
| 429 | previše zahtjeva u minuti | `{"error": "Too many requests. Try again in a minute."}` |
| 400 | samo `/web_page_redirect`: neispravno tijelo | `{"error": "Invalid payload"}`, `{"error": "travel_from_code and travel_to_code are required"}` ili `{"error": "travel_date must be in YYYY-MM-DD format"}` |
| 200 | greška na našem poslužitelju | `{"status": 500}` |

**Greška poslužitelja dolazi sa statusom HTTP 200.** Zato uz HTTP status
provjeri i postoji li u odgovoru očekivani popis (`harbors`, `trips`,
`informations`, `business_premises`). Ako ga nema, to tretiraj kao grešku, a ne
kao prazan popis.

Na 429 pričekaj pa ponovi, ali pokušaje ne vrti u petlji. Ako poslužitelj ne
odgovori ili vrati grešku, prikaži stranicu bez tog dijela. Obavijesti i popis
polazaka nisu razlog da stranica prestane raditi.

---

## Provjera prije objave

- [ ] ključ je na poslužitelju, ne u kodu stranice
- [ ] luke se traže po `code`
- [ ] prikazuje se `actual_departure`, ne `departure`
- [ ] prazan `trips` daje poruku „nema polaska", ne grešku
- [ ] datum se šalje kao `YYYY-MM-DD`
- [ ] odgovor bez očekivanog popisa tretira se kao greška
- [ ] obavijesti se prikazuju po `severity`, a prazan popis skriva blok
- [ ] tekst obavijesti ispisuje se kao tekst, ne kao HTML
- [ ] posjetitelj se šalje na `redirectUrl` iz odgovora, ne na ručno složenu adresu
- [ ] odgovori se pamte nekoliko minuta, zbog ograničenja od 30 zahtjeva u minuti

---

Za ključ, dopuštenu domenu ili prelazak na produkcijsku adresu javi se
podršci.
