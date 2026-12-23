// Početni podaci produkcijske baze — pokreće se JEDNOM, na app VM-u, nakon što
// su servisi prvi put startali (tada su tablice već stvorene).
//
//   cd /opt/travelo
//   PRVI_KORISNIK=ime.prezime PRVI_IME=Ime PRVI_PREZIME=Prezime \
//   PRVI_OIB=12345678901 PRVI_OZNAKA=IP \
//   PRVI_LOZINKA='…' node deploy/produkcija/pocetni_podaci.js
//
// Radi:
//   1. države (šifrarnik za R1 na webshopu, adresar, SAOP) — backoffice.countries
//   2. prvi korisnik portala sa svim modulima — backoffice.users + users_permissions
//      (auth ga dobije pri sljedećem startu: `pm2 restart travelo-auth-service`)
//
// Spajanje: iste env varijable kao servisi (deploy/produkcija/OKOLINA.md) —
// DB_BACKOFFICE_SERVICE_* ili DB_HOST/DB_PORT/DB_USER/DB_PASS. Baza je iz
// travelo-control-service/config/databases_configs.prod.json.
// Ponovno pokretanje ne smeta: postojeće države i korisnik se preskaču.
// Lozinka se ne ispisuje i ne sprema nigdje osim kao bcrypt u bazi.
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..', '..');
const { Client } = require(path.join(ROOT, 'travelo-backoffice-service', 'node_modules', 'pg'));
const bcrypt = require(path.join(ROOT, 'travelo-backoffice-service', 'node_modules', 'bcrypt'));
const DRZAVE = require(path.join(ROOT, 'travelo-backoffice-service', 'dbModels', 'countries.seed'));
const DB = require(path.join(ROOT, 'travelo-control-service', 'config', 'databases_configs.prod.json')).backoffice_service;
const MODULI = require(path.join(ROOT, 'travelo-control-service', 'config', 'modules_configs.json')).modules;

const env = (polje) => process.env[`DB_BACKOFFICE_SERVICE_${polje}`] || process.env[`DB_${polje}`] || '';

(async () => {
    const cl = new Client({
        host: env('HOST'),
        port: Number(env('PORT')) || 25060,
        database: env('NAME') || DB.db_name,
        user: env('USER'),
        password: env('PASS'),
        ssl: { rejectUnauthorized: false },
    });
    if (!cl.host || !cl.user) throw new Error('DB_HOST i DB_USER (ili DB_BACKOFFICE_SERVICE_*) nisu postavljeni');
    await cl.connect();

    // 1. Države
    let novih = 0;
    for (const [code, hr, en] of DRZAVE) {
        const r = await cl.query(
            `INSERT INTO countries (code, name_hr, name_en, is_active, "createdAt", "updatedAt")
             VALUES ($1, $2, $3, true, now(), now()) ON CONFLICT (code) DO NOTHING`,
            [code, hr, en],
        );
        novih += r.rowCount;
    }
    console.log(`države: dodano ${novih}, ukupno ${DRZAVE.length} u šifrarniku`);

    // 2. Prvi korisnik
    const k = {
        username: (process.env.PRVI_KORISNIK || '').trim(),
        name: (process.env.PRVI_IME || '').trim(),
        surname: (process.env.PRVI_PREZIME || '').trim(),
        legal_id: (process.env.PRVI_OIB || '').trim(),
        mark: (process.env.PRVI_OZNAKA || '').trim(),
        lozinka: process.env.PRVI_LOZINKA || '',
    };
    if (!k.username) {
        console.log('prvi korisnik: PRVI_KORISNIK nije zadan — preskačem');
    } else {
        const ima = await cl.query('SELECT uuid FROM users WHERE username = $1', [k.username]);
        if (ima.rowCount) {
            console.log(`prvi korisnik: ${k.username} već postoji — preskačem`);
        } else {
            if (!k.name || !k.surname || !k.legal_id || !k.mark) throw new Error('PRVI_IME, PRVI_PREZIME, PRVI_OIB i PRVI_OZNAKA su obavezni');
            if (k.lozinka.length < 10) throw new Error('PRVI_LOZINKA mora imati barem 10 znakova');
            const uuid = crypto.randomUUID();
            await cl.query('BEGIN');
            await cl.query(
                `INSERT INTO users (uuid, name, surname, legal_id, username, password, mark, is_company_employee, is_active, "createdAt", "updatedAt")
                 VALUES ($1, $2, $3, $4, $5, $6, $7, true, true, now(), now())`,
                [uuid, k.name, k.surname, k.legal_id, k.username, await bcrypt.hash(k.lozinka, 10), k.mark],
            );
            for (const m of MODULI) {
                await cl.query(
                    `INSERT INTO users_permissions (uuid, user_uuid, user_name, user_surname, user_username, user_mark, module_acr, module_name, is_active, "createdAt", "updatedAt")
                     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, true, now(), now())`,
                    [crypto.randomUUID(), uuid, k.name, k.surname, k.username, k.mark, m.acr, m.title?.hr || m.acr],
                );
            }
            await cl.query('COMMIT');
            console.log(`prvi korisnik: ${k.username} stvoren, modula ${MODULI.length} — sad: pm2 restart travelo-auth-service`);
        }
    }
    await cl.end();
})().catch((e) => { console.error('GREŠKA:', e.message); process.exit(1); });
