# Deploy 2026-12-13 — prelazak na novi RabbitMQ (Task #835)

Pretpostavka: VM je odradio `DEPLOY-2026-12-12.md` (Task #834).

Što se mijenja:

- **Task #835** — svih 7 servisa koji koriste RabbitMQ čita adresu iz
  `RABBITMQ_URL` (auth i backoffice su to već imali; channel-terminals, sales,
  transactions, web_portal i web-sales imali su je zakucanu). Bez varijable
  ostaje stari broker 209.38.200.220.
- **Novi broker:** droplet `RABBITMQ-server`, javni IP 64.226.80.67, vhost
  `boat`, korisnik `boat`. Izvana je otvoren samo SSH; 5672 je dostupan samo
  iz privatne mreže `10.114.0.0/20`, pa se VM spaja na **privatni** IP brokera.

Nema migracija ni novih npm paketa, portal se ne builda. Poruke koje su u
trenutku prelaska na starom brokeru se ne prenose — to su samo obavijesti o
promjenama (korisnici, uređaji, partneri), a servisi ionako pri startu
povuku stanje.

## 0. Provjera mreže (prije svega)

Na VM-u:

```bash
ssh deploy@46.101.176.117
ip -4 addr show eth1 | grep inet          # mora biti 10.114.0.x
nc -zv <PRIVATNI_IP_RABBITMQ> 5672         # "succeeded"
```

Privatni IP brokera: na RabbitMQ serveru `ip -4 addr show eth1 | grep inet`.
Ako `nc` ne prolazi, ne idi dalje — VM i broker nisu u istoj VPC mreži ili
firewall (`ufw status` na brokeru) ne pušta raspon VM-a.

## 1. Kod

```bash
cd ~/opt/TraveloApp        # radna kopija je /root/opt/TraveloApp
git pull
git log -1 --oneline       # commit s ovim uputama ili noviji
```

## 2. Adresa brokera u okolinu

U `~/.profile` (uz ostale tajne) dodaj jedan redak — lozinka je ona koju je
ispisalo kreiranje vhosta `boat`:

```bash
nano ~/.profile
# na kraj:
export RABBITMQ_URL='amqp://boat:<LOZINKA_BOAT>@<PRIVATNI_IP_RABBITMQ>:5672/boat'

source ~/.profile
echo "$RABBITMQ_URL" | sed 's#//[^@]*@#//***@#'    # provjera bez lozinke
```

## 3. Restart servisa

Prvo potrošači (otvore queue-ove na novom brokeru), zatim oni koji šalju.

```bash
pm2 restart travelo-auth-service travelo-sales-service travelo-transactions-service travelo-web-sales-service --update-env
sleep 10
pm2 restart travelo-backoffice-service --update-env
sleep 10
pm2 restart travelo-channel-terminals-service travelo-web_portal-service --update-env
pm2 save
```

## 4. Provjera

Na RabbitMQ serveru (PuTTY na 64.226.80.67):

```bash
rabbitmqctl list_connections -p boat user peer_host state
rabbitmqctl list_queues -p boat name consumers messages
```

- veze moraju dolaziti s privatnog IP-a VM-a, `state` = `running`;
- queue-ovi `travelo_*_boat` postoje, `consumers` ≥ 1, `messages` 0 (ne
  gomilaju se).

Na VM-u — nema grešaka spajanja:

```bash
pm2 logs --lines 50 --nostream | grep -iE "amqp|rabbit|ECONNREFUSED|ETIMEDOUT|ACCESS_REFUSED"
```

Funkcionalno: u portalu promijeni nešto što se sinkronizira (npr. korisnika
u Backoffice → Korisnici ili naplatni uređaj) i provjeri da je promjena stigla
(prijava tim korisnikom / desk sync). Na brokeru se tada vidi poruka kroz
`travelo_auth_service_boat`.

## Povratak na stari broker (ako nešto ne radi)

```bash
nano ~/.profile          # obriši ili zakomentiraj redak RABBITMQ_URL
unset RABBITMQ_URL
pm2 restart travelo-auth-service travelo-sales-service travelo-transactions-service travelo-web-sales-service travelo-backoffice-service travelo-channel-terminals-service travelo-web_portal-service --update-env
pm2 save
```

## Lokalni dev

Lokalno se ništa ne mijenja dok se `RABBITMQ_URL` ne postavi — lokalni
servisi i dalje idu na stari broker. Za prelazak: PuTTY tunel
`5673 → 127.0.0.1:5672` na 64.226.80.67, pa u okolinu lokalnog PM2:
`RABBITMQ_URL=amqp://boat-dev:<LOZINKA>@localhost:5673/boat-dev`.
Vhost `boat-dev` je odvojen od `boat`, pa lokalni servisi ne primaju promjene
s VM-a i obrnuto.

## Nakon prelaska

Stari broker 209.38.200.220 koristi i bus projekt — ne gasiti ga dok i bus
ne prijeđe (vhost `bus` je spreman).
