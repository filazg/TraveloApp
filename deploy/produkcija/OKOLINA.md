# Okolina produkcijskih app VM-ova

Sve vrijednosti idu u `~/.profile` korisnika pod kojim radi pm2 (isto na
**oba** app VM-a), pa `pm2 restart ecosystem.config.js --update-env`. Ovdje su
samo nazivi i namjena — **vrijednosti nikad u repo, na razvojna računala ni u
chat.** Nijedna tajna nije ista kao na testu.

Tajne generirati na VM-u, npr. `openssl rand -hex 32`, i prenijeti na drugi VM
sigurnim kanalom.

## Okolina i infrastruktura

| Varijabla | Namjena |
|---|---|
| `APP_ENV=prod` | control čita `*_configs.prod.json`; uključuje provjere tajni pri startu |
| `TZ=Europe/Zagreb` | postavlja ga ecosystem (backend računa lokalnim vremenom) |
| `TRAVELO_SCHEDULERS` | ne postavljati (zadano uključeno); poslove radi samo voda (#911) |
| `RABBITMQ_URL` | `amqp://<korisnik>:<lozinka>@<privatna adresa brokera>:5672/<vhost>` — na produkciji **obavezan**, nema rezervnog brokera |
| `TRAVELO_BROKER_NS` | prefiks redova/exchangea (zadano `boat`) |
| `AUTH_COOKIE_DOMAIN` | domena kolačića prijave portala (npr. `booking.krilo.hr`) |

## Baza (control → servisi)

| Varijabla | Namjena |
|---|---|
| `DB_HOST`, `DB_PORT` | **privatni** host managed baze (VPC) i port |
| `DB_USER`, `DB_PASS` | zajednički korisnik aplikacije (npr. `travelo_app`) |
| `DB_<SERVIS>_<POLJE>` | po potrebi zaseban korisnik/lozinka po servisu, npr. `DB_AUTH_SERVICE_PASS`, `DB_BOAT_SERVICE_USER` (polja HOST, PORT, NAME, USER, PASS) |

## Prijave i tajne aplikacije

| Varijabla | Servis | Namjena |
|---|---|---|
| `JWT_SECRET` | auth, channel-api | potpis prijava (portal, uređaji, partneri) — **obavezan**, bez njega servis ne starta |
| `TERMINAL_ACCESS_TTL` | auth | trajanje access tokena uređaja (zadano 30d) |
| `LAN_SYNC_SECRET` | channel-terminals | ključ LAN javljanja skenera — isti na oba VM-a (#914) |
| `AKD_CERT_KEY` | akd | ključ kriptirane kopije AKD certifikata — isti na oba VM-a (#915) |
| `DESK_UPDATER_USERS` | web_portal | tko smije u modul Sistem (zadano `nfilipec`) |

## Integracije

| Varijabla | Namjena |
|---|---|
| `MONRI_MERCHANT_KEY`, `MONRI_AUTHENTICITY_TOKEN`, `MONRI_FORM_URL`, `MONRI_TRUSTED_IPS` | Monri produkcija — bez njih web-sales radi, ali je plaćanje karticom isključeno (webhook i povratak se odbijaju; testne rezervne vrijednosti se na prod ne koriste) — #930 |
| `WEB_SALES_PUBLIC_URL`, `WEB_V2_PATH`, `WEB_V2_FALLBACK_SUCCESS_URL`, `WEB_SALE_PUBLIC_PATH` | adrese webshopa za povratak s plaćanja |
| `PARTNER_API_KEY`, `PARTNER_ALLOWED_ORIGINS` | ključevi i origini web page API-ja iz okoline (i dalje vrijede); preporučeno: ključevi u portalu, Sistem → Web Page API (#936) |
| `YESCOR_CLIENT_ID`, `YESCOR_CLIENT_SECRET`, `YESCOR_APP_SECRET`, `YESCOR_TOKEN_URL`, `YESCOR_API_URL`, `YESCOR_ENVIRONMENT` | F2 e-račun, produkcijski pretinac |
| `SEYFOR_BASE_URL`, `SEYFOR_USERNAME`, `SEYFOR_PASSWORD`, `SEYFOR_ORGANISATION_ID`, `SEYFOR_LINK_TO_BOOK` | SAOP |
| `SUDREG_CLIENT_ID`, `SUDREG_CLIENT_SECRET` | Sudski registar (produkcijski ključ) |
| `SEVENPAY_*` | 7pay produkcija (package_name, api_key, email, password, partner_id, merchant_tax_id, …) |
| `AKD_EV3_SEOP_F2`, `AKD_EV3_SEOP_F3` | ključevi EV3 otočnih iskaznica |
| `RESEND_API_KEY`, `RESEND_FROM` | slanje mailova (novi ključ, domena s DKIM-om) |
| `PUBLIC_ORIGINS` | gateway: dopušteni origini (CORS) |
| `SALE_CUTOFF_MINUTES`, `API_ORDER_HOLD_MINUTES`, `SAOP_ADRESAR_SYNC_MIN` | opcionalno — zadane vrijednosti su u kodu |

## Feed nadogradnji (DO Spaces, #913)

| Varijabla | Namjena |
|---|---|
| `UPDATES_STORAGE=spaces` | feedovi na Spaces umjesto diska |
| `SPACES_ENDPOINT`, `SPACES_REGION` | npr. `https://fra1.digitaloceanspaces.com`, `fra1` |
| `SPACES_BUCKET`, `SPACES_KEY`, `SPACES_SECRET` | bucket i ključ s pravom upisa |
| `SPACES_PUBLIC_URL` | javna (CDN) adresa bucketa |
| `SPACES_PREFIX` | opcionalno, npr. `boat/` |

## Portal i webshop (build)

| Varijabla | Namjena |
|---|---|
| `PUBLIC_APP_URL` | adresa gatewaya za portal i partnersku prodaju (build) |
| `PUBLIC_WEB_SALES_URL` | adresa web-sales servisa za webshop (build) |

## Provjera

```bash
pm2 ls                                            # svi online, restarti ne rastu
pm2 logs --lines 200 --nostream | grep -E "nisu postavljeni|RABBITMQ_URL nije|AKD_CERT_KEY nije"
```
