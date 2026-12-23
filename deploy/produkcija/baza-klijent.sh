#!/usr/bin/env bash
# ---------------------------------------------------------------------------
# TraveloApp produkcija — prava na bazama jednog klijenta u zajednickom clusteru
#
# Prije: u DO sucelju napravljeni korisnik <klijent>app i 7 baza
# <klijent>-<servis>-db; trusted sources ukljucuju tag klijenta.
#
# Pokretanje s app VM-a tog klijenta (unutar trusted sources):
#   bash baza-klijent.sh <klijent> <db_host> [port]
#   npr.  bash baza-klijent.sh krilo private-traveloappboat-pg-xxxx.db.ondigitalocean.com 5432
#
# Trazi lozinku korisnika doadmin (DO -> cluster -> Overview -> Connection
# details). Lozinka se ne ispisuje i ne ostaje u povijesti naredbi.
#
# Sto radi, za svaku od 7 baza:
#   - shema public: oduzeta sva prava PUBLIC-u, USAGE+CREATE samo <klijent>app
# Tablice koje servisi stvore pripadaju <klijent>app i nitko drugi ih ne moze
# citati ni mijenjati. Drugi klijent se moze spojiti na bazu, ali u njoj ne
# vidi podatke niti moze stvarati objekte.
# ---------------------------------------------------------------------------
set -euo pipefail

KLIJENT="${1:?Navedite klijenta, npr. krilo}"
HOST="${2:?Navedite host baze}"
PORT="${3:-5432}"
KORISNIK="${KLIJENT}app"
SERVISI=(auth backoffice boat transactions sales booking web-sales)

command -v psql >/dev/null || { apt-get update -q && apt-get install -y -q postgresql-client; }

read -rsp "Lozinka korisnika doadmin: " PGPASSWORD; echo
export PGPASSWORD PGSSLMODE=require

psql_admin() { psql -h "$HOST" -p "$PORT" -U doadmin -v ON_ERROR_STOP=1 -q "$@"; }

# korisnik mora postojati (napravljen u DO sucelju)
psql_admin -d defaultdb -tAc "SELECT 1 FROM pg_roles WHERE rolname='${KORISNIK}'" | grep -q 1 \
  || { echo "Korisnik ${KORISNIK} ne postoji — napravite ga u DO sucelju."; exit 1; }

for s in "${SERVISI[@]}"; do
  DB="${KLIJENT}-${s}-db"
  psql_admin -d defaultdb -tAc "SELECT 1 FROM pg_database WHERE datname='${DB}'" | grep -q 1 \
    || { echo "Baza ${DB} ne postoji — napravite je u DO sucelju."; exit 1; }
  # Prava SPAJANJA na bazu se NE diraju: DO Advanced pooler se prema bazi spaja
  # svojim internim korisnikom preko PUBLIC prava; REVOKE CONNECT FROM PUBLIC
  # rusi sve prijave na tu bazu (server_login_retry). Klijente dijeli shema.
  psql_admin -d "${DB}" -c "REVOKE ALL ON SCHEMA public FROM PUBLIC;" \
                        -c "GRANT USAGE, CREATE ON SCHEMA public TO ${KORISNIK};"
  echo "[OK] ${DB}"
done

unset PGPASSWORD
echo
echo "GOTOVO. Samo ${KORISNIK} moze raditi u shemi public baza ${KLIJENT}-*-db."
echo "Provjera:  PGSSLMODE=require psql -h ${HOST} -p ${PORT} -U ${KORISNIK} -d ${KLIJENT}-auth-db -c 'select current_user'"
