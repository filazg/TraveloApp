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
#   - nitko osim <klijent>app (i doadmin) se ne moze spojiti  (REVOKE ... FROM PUBLIC)
#   - <klijent>app smije se spojiti i stvarati tablice u shemi public
# Tablice koje servisi stvore pripadaju <klijent>app. Drugi klijenti u istom
# clusteru ne vide ove baze, a ni ovaj klijent njihove.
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
  psql_admin -d defaultdb -c "REVOKE CONNECT, TEMPORARY ON DATABASE \"${DB}\" FROM PUBLIC;" \
                          -c "GRANT CONNECT, TEMPORARY ON DATABASE \"${DB}\" TO ${KORISNIK};"
  psql_admin -d "${DB}" -c "REVOKE ALL ON SCHEMA public FROM PUBLIC;" \
                        -c "GRANT USAGE, CREATE ON SCHEMA public TO ${KORISNIK};"
  echo "[OK] ${DB}"
done

unset PGPASSWORD
echo
echo "GOTOVO. ${KORISNIK} vidi samo baze ${KLIJENT}-*-db."
echo "Provjera:  PGSSLMODE=require psql -h ${HOST} -p ${PORT} -U ${KORISNIK} -d ${KLIJENT}-auth-db -c 'select current_user'"
