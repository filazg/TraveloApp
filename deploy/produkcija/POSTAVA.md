# Postava produkcije — TraveloApp (boat)

Redoslijed od praznog DO računa do prve prodaje. Naredbe na produkciji
pokreće čovjek; tajne nikad u repo, na razvojna računala ni u chat.
Popis env varijabli: [`OKOLINA.md`](OKOLINA.md). nginx: [`nginx/`](nginx/).

Odluke (22.12.2026.): zaseban DO Team po proizvodu; **Load Balancer + 2 app
VM-a**; managed PostgreSQL sa standby čvorom; RabbitMQ VM; DO Spaces za
feedove nadogradnji; **TLS passthrough** na LB-u (certifikat u nginxu);
AKD/SEOP ide kroz **uredsko računalo** (tunel prema oba VM-a).

Oznake u tekstu: `APP_DOMENA` (portal, uređaji, partnerski API — npr.
`booking.krilo.hr`), `VPC_CIDR` (mreža VPC-a).

---

## 1. DigitalOcean

1. **Team** „Travelo Boat – produkcija”; 2FA obavezan za sve članove.
   Project „production” za preglednost.
2. **VPC** u FRA1 (zabilježi `VPC_CIDR`).
3. **Managed PostgreSQL** (FRA1, isti VPC), projekt Core — **Advanced**
   edition (Standard od 30.11.2026. nema standby ni >4 GB), PG 18,
   2 vCPU / 8 GB (197 veza; jedan klijent ≈ 75). Standby čvor po potrebi
   (klik na istom clusteru).
   - Više klijenata dijeli cluster. Po klijentu (DO sučelje):
     korisnik **`<klijent>app`** (bez crtice/podvlake, npr. `kriloapp`) i 7 baza
     **`<klijent>-<servis>-db`**: auth, backoffice, boat, transactions, sales,
     booking, web-sales (npr. `krilo-auth-db`).
   - Trusted sources: **tag klijenta** (npr. `krilo`).
   - Prava: s app VM-a klijenta `bash baza-klijent.sh <klijent> <db_host>`
     (shema public samo za `<klijent>app`; prava spajanja na bazu NE dirati — DO pooler se spaja preko PUBLIC).
   - Zabilježi **privatni** host i port (→ `DB_HOST`, `DB_PORT`).
   - Backups: uključeni, point-in-time 7 dana.
4. **Droplets** (Ubuntu 24.04, FRA1, isti VPC, samo SSH ključ):
   - `boat-app-1`, `boat-app-2` — 4 vCPU / 8 GB
   - `boat-mq` — 1–2 GB (RabbitMQ)
5. **Spaces** bucket (FRA1), npr. `travelo-boat-updates`, uključen CDN.
   Ključ s pravom upisa samo u taj bucket (→ `SPACES_KEY`, `SPACES_SECRET`).
6. **Load Balancer** (FRA1, isti VPC), cilj: oba app VM-a.
   - Forwarding: TCP 443 → 443 i TCP 80 → 80 (**passthrough**)
   - **PROXY protocol: uključen**
   - Health check: HTTP, port **8080**, putanja **`/healthz`** (zadano je 80 `/` — obavezno promijeniti). Forwarding pravila MORAJU biti **TCP** (ne HTTP) — tada i health check nosi PROXY zaglavlje
7. **Cloud Firewall** (pravila po tagovima):
   - `jump` (`core-jump`): 22 sa svih adresa (štiti ga ključ + 2FA + fail2ban)
   - `app`: 80/443 samo s Load Balancera; 8080 samo iz VPC-a; **22 samo s taga `jump`**
   - `mq`: 5672 samo s tagova klijenata (npr. `krilo`); **22 samo s taga `jump`**
8. **DNS**: `APP_DOMENA` (booking.krilo.hr) → adresa Load Balancera.

## 1a. Jump host (`core-jump`)

Ured nema stalnu IP adresu → SSH prema van ima samo jump host; svi ostali
strojevi primaju SSH samo s njega. Droplet: Basic 1 vCPU / 1 GB, Ubuntu 24.04,
projekt Core, tagovi `core`, `jump`, SSH ključ `travelo-prod`.

```bash
# kao root, odmah nakon izrade (skripta je deploy/produkcija/jump-host.sh)
bash jump-host.sh nfilipec      # na kraju skenirati QR kod u aplikaciji za 2FA
```

Ne zatvarati root sesiju dok u drugom prozoru ne prođe `ssh core-jump`.
Rezervni ulaz: DO → Droplet → Recovery Console.

`~/.ssh/config` na računalu administratora (privatni ključ ostaje samo ondje):

```
Host core-jump
    HostName <javna adresa core-jump>
    User nfilipec
    IdentityFile ~/.ssh/travelo_prod
    IdentitiesOnly yes

Host krilo-app-1 krilo-app-2 core-mq
    User root
    IdentityFile ~/.ssh/travelo_prod
    IdentitiesOnly yes
    ProxyJump core-jump
Host krilo-app-1
    HostName <privatni IP>
Host krilo-app-2
    HostName <privatni IP>
Host core-mq
    HostName <privatni IP>
```

AKD tunel s uredskog računala ide kroz jump host (korisnik `seoptunel`, samo
ključ, bez ljuske): `ssh -J seoptunel@<core-jump> seoptunel@<app VM> -N -R ...`,
po jedan tunel za svaki app VM. Na jump hostu u
`/home/seoptunel/.ssh/authorized_keys`:
`restrict,port-forwarding,permitopen="<app-1>:22",permitopen="<app-2>:22" ssh-ed25519 ...`

## 2. RabbitMQ (`boat-mq`)

```bash
apt update && apt install -y rabbitmq-server
rabbitmqctl add_vhost boat
rabbitmqctl add_user travelo '<lozinka>'
rabbitmqctl set_permissions -p boat travelo '.*' '.*' '.*'
rabbitmqctl delete_user guest
ufw allow OpenSSH && ufw allow from VPC_CIDR to any port 5672 && ufw enable
```

`RABBITMQ_URL=amqp://travelo:<lozinka>@<privatna adresa boat-mq>:5672/boat`

## 3. App VM-ovi (isto na `boat-app-1` i `boat-app-2`)

### 3.1 Sustav

```bash
adduser --disabled-password travelo
apt update && apt install -y nginx git
# Node 22 LTS (kao razvoj) i pm2
curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt install -y nodejs
npm i -g pm2
timedatectl set-timezone Europe/Zagreb
# SSH: samo ključevi, bez root prijave
sed -i 's/^#\?PasswordAuthentication.*/PasswordAuthentication no/; s/^#\?PermitRootLogin.*/PermitRootLogin no/' /etc/ssh/sshd_config
apt install -y fail2ban unattended-upgrades && systemctl restart ssh
```

### 3.2 Kod

```bash
mkdir -p /opt/travelo && chown travelo: /opt/travelo
su - travelo
git clone <repo> /opt/travelo && cd /opt/travelo
git checkout <označeni commit koji je prošao test>
for d in travelo-*-service travelo-portal travelo-partner-sales travelo-web-sales-v2; do
  [ -f "$d/package.json" ] && (cd "$d" && npm ci)
done
```

**Preglednik za PDF (puppeteer 26, #934):** treba sistemski `unzip` (u app-vm.sh)
i jednom po nadogradnji puppeteera, kao korisnik koji pokreće pm2:

```bash
cd /opt/travelo/travelo-transactions-service && npx puppeteer browsers install chrome
```

Bez toga izrada karata i računa (PDF) javlja „Could not find Chrome".

### 3.3 Okolina

U `~/.profile` korisnika `travelo` sve iz [`OKOLINA.md`](OKOLINA.md):
`APP_ENV=prod`, `DB_*`, `RABBITMQ_URL`, `JWT_SECRET`, `LAN_SYNC_SECRET`,
`AKD_CERT_KEY`, `AUTH_COOKIE_DOMAIN`, Monri, YesCor, `UPDATES_STORAGE=spaces` +
`SPACES_*`, `PUBLIC_APP_URL`, `PUBLIC_WEB_SALES_URL`…

- `JWT_SECRET`, `LAN_SYNC_SECRET`, `AKD_CERT_KEY`: generiraj jednom
  (`openssl rand -hex 32`) i postavi **iste** na oba VM-a.
- Servisi bez `JWT_SECRET` **ne startaju** (namjerno); bez Monri ključeva webshop radi bez plaćanja.

### 3.4 nginx

```bash
cp deploy/produkcija/nginx/travelo-proxy.conf /etc/nginx/snippets/
cp deploy/produkcija/nginx/travelo.conf /etc/nginx/sites-available/travelo.conf
# zamijeni APP_DOMENA (booking.krilo.hr), VPC_CIDR (10.20.0.0/20) i
# FEED_ADRESA (<SPACES_PUBLIC_URL>/<SPACES_PREFIX> bez kose crte na kraju)
ln -s /etc/nginx/sites-available/travelo.conf /etc/nginx/sites-enabled/
rm -f /etc/nginx/sites-enabled/default
# certifikat *.krilo.hr s PUNIM lancem (uključujući cross-cert USERTrust)
#   /etc/ssl/krilo/fullchain.pem, /etc/ssl/krilo/privkey.pem (chmod 600)
nginx -t && systemctl reload nginx
```

### 3.5 AKD tunel (uredsko računalo → ovaj VM)

```bash
adduser --disabled-password --shell /usr/sbin/nologin seoptunel
# ~seoptunel/.ssh/authorized_keys — ključ s uredskog računala:
# restrict,port-forwarding,permitlisten="127.0.0.1:7444",permitopen="127.0.0.1:1" ssh-ed25519 AAAA…
echo "127.0.0.1 seop.akd.hr demo-seop.akd.hr" >> /etc/hosts
printf 'ClientAliveInterval 30\nClientAliveCountMax 3\n' >> /etc/ssh/sshd_config && systemctl restart ssh
```

Na **uredskom računalu** tunel prema **oba** VM-a postavlja
`deploy/seop-tunnel/tunel-prod.ps1` (ispiše i gotove retke za `authorized_keys`);
koraci su u `deploy/seop-tunnel/README.md`, dio Produkcija.

### 3.6 SPA build i pokretanje

```bash
cd /opt/travelo && source ~/.profile
bash deploy/spa_build.sh                    # portal, partnerska prodaja, webshop
pm2 start ecosystem.config.js --only travelo-control-service --update-env
sleep 8
pm2 start ecosystem.config.js --only travelo-backoffice-service --update-env
sleep 12
SPA_MODE=preview pm2 start ecosystem.config.js --update-env   # ostali servisi + SPA
pm2 save && pm2 startup                     # naredbu koju ispiše pokreni kao root
curl -s localhost:5100/healthz              # {"ok":true,…}
```

## 4. Početni podaci (JEDNOM, na jednom VM-u)

Nakon prvog starta (tablice su stvorene):

```bash
cd /opt/travelo && source ~/.profile
PRVI_KORISNIK=ime.prezime PRVI_IME=Ime PRVI_PREZIME=Prezime \
PRVI_OIB=<OIB> PRVI_OZNAKA=<oznaka> PRVI_LOZINKA='<lozinka, min. 10 znakova>' \
node deploy/produkcija/pocetni_podaci.js
pm2 restart travelo-auth-service            # auth povuče novog korisnika
```

Skripta upiše države (R1, adresar, SAOP) i prvog korisnika portala sa svim
modulima. Booking sam stvara kategorije kapaciteta (i BEZ_KAPACITETA).

U portalu (`https://APP_DOMENA/portal/`), redom:
1. **Tvrtka** (OIB tvrtke = OIB YesCor pretinca), poslovni prostori, naplatni
   uređaji (TID/OTP), sredstva plaćanja, korisnici.
2. Matični podaci plovidbe — luke, linije, brodovi, vrste karata (dojenče na
   kategoriju **BEZ_KAPACITETA**), plovidbeni redovi i cjenici. Ne prenosi se
   dump testa; ciljani uvoz (skripte još treba napraviti) ili unos.
3. **Sistem → SEOP servis**, AKD certifikati (učitavanje kroz portal — drugi VM
   ih dobije sam za minutu, uz `AKD_CERT_KEY`).
4. Postavke web prodaje i partnera; partnerski API ključevi (**novi**, ne s testa).

## 5. Klijenti

### Desk
```bash
cd travelo-boat-desk
npm run package
```
Isti instaler kao za test (od 1.0.39). U postavkama sustava blagajne
`backend_url = https://APP_DOMENA/app` — nadogradnje traži na istom poslužitelju
(`/desk-updates/`, nginx preusmjerava na Spaces). Objava nadogradnji: portal →
Desktop verzije (ide na Spaces).

### Mobile (Sunmi)
Isti APK kao na testu (izdanje 1.0.20+). Okolina se bira pri uparivanju.

1. **Instalacija**: Sunmi store ili `adb install <apk>`.
2. **Kiosk** (samo uređaji koji trebaju biti zaključani), jednom po uređaju:
   ```
   adb shell dpm set-device-owner com.traveloapp.boat/.kiosk.KioskAdminReceiver
   ```
   Ne prolazi ako je na uređaju prijavljen **bilo koji račun** (Google, Sunmi):
   račun privremeno ukloniti (Postavke → Računi), postaviti vlasnika, pa ga po
   potrebi vratiti. Bez vlasnika uređaja aplikacija radi normalno, samo bez
   kioska i bez tihe nadogradnje (nadograđuje se kroz Sunmi store).
   Zatim u servisnom izborniku uključiti kiosk.
3. **Uparivanje**: Poslužitelj **Produkcija** (`booking.krilo.hr/app`), TID i
   OTP iz portala. Na produkciji nema žute trake „Testno okruženje”.
4. **Nadogradnje**: portal → Sistem → Verzije aplikacija (APK na Spaces,
   razina obavijest … kritično). Uređaji u kiosku se nadograđuju sami nakon
   „Nadogradi” i ostaju u kiosku; ostali kroz Sunmi store.

Prelazak uređaja s testa na produkciju: Servisni izbornik → **Ukloni
uparivanje** (ne „Ukloni upravljanje uređajem”) → Produkcija → produkcijski
TID/OTP. Ponovna instalacija nije potrebna.

## 6. Provjera prije puštanja

- `curl -s https://APP_DOMENA/app/…` s vanjskog stroja; LB pokazuje oba VM-a
  zdrava (`/healthz` 200).
- Sistem → Prijave na sustav: vidi se **prava javna adresa**, ne LB ni 127.0.0.1.
- Sistem → Uređaji i verzije: uređaji se javljaju sa SN-om.
- `pm2 logs --lines 200 --nostream | grep -E "nisu postavljeni|RABBITMQ_URL nije|AKD_CERT_KEY nije|vodstvo"` —
  na točno jednom VM-u „ova instanca je voda”.
- Probna prodaja na jednom uređaju i jednoj liniji (fiskalizirani računi su
  stvarni — dogovoriti storno/postupak unaprijed).
- Sunmi i desk: TLS lanac (stari klijenti bez Root R46).

## 7. Deploy nove verzije (rolling)

1. Migracije (ako ih izdanje ima) jednom, prije prvog VM-a; moraju biti
   kompatibilne unatrag.
2. VM1: u Load Balanceru isključi (ili pričekaj da health check padne) →
   `git fetch && git checkout <tag>` → `npm ci` gdje su se mijenjali paketi →
   `bash deploy/spa_build.sh` ako se mijenjao SPA → `pm2 restart … --update-env`
   (control prvi) → `/healthz` 200 → vrati u LB.
3. Isto VM2.

## Još nije gotovo (vidi `docs/produkcija/PLAN.md`)

- Sigurnost iz faze 3 (interni token, lozinke partnera, `helmet`,
  `rejectUnauthorized`, IP whitelist partnera)
- Vanjski kriptirani backup s object lockom (faza 2)
- Skripte za ciljani uvoz matičnih podataka s testa
- Produkcijski pristupi integracija (FINA, YesCor, Monri, 7pay, AKD, Sudreg,
  SAOP, Resend)
