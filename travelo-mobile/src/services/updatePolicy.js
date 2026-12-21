// Pravilo nadogradnje (portal: Sistem → Verzije aplikacija), stiže uz
// heartbeat: { latest_version, level, message, rok, file: { name, sha256, size } }.
//
// Razine: obavijest | preporuceno | vazno | kriticno. Kod 'kriticno' se ne
// izdaju novi računi dok se uređaj ne nadogradi (storno, zatvaranje smjene i
// slanje računa rade). 'vazno' s prošlim rokom vrijedi kao kritično.
//
// Pravilo se sprema u SQLite (vrijedi bez mreže i nakon restarta) i prestaje
// vrijediti samo od sebe čim je aplikacija na toj (ili novijoj) verziji.
import { useEffect, useState } from 'react';
import { getSetting, setSetting } from '../db/db';

const KLJUC = 'update_policy';
const pkg = require('../../package.json');

const dijelovi = (v) => String(v || '').trim().split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
export function usporediVerzije(a, b) {
    const pa = dijelovi(a), pb = dijelovi(b);
    for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
        const d = (pa[i] || 0) - (pb[i] || 0);
        if (d) return d > 0 ? 1 : -1;
    }
    return 0;
}

let spremljeno; // undefined = još nije učitano
const slusaci = new Set();

function izracunaj(u) {
    if (!u || !u.latest_version) return null;
    if (usporediVerzije(pkg.version, u.latest_version) >= 0) return null;
    let level = u.level;
    if (level === 'vazno' && u.rok && new Date(u.rok) <= new Date()) level = 'kriticno';
    return { ...u, level, current_version: pkg.version };
}

async function ucitaj() {
    if (spremljeno !== undefined) return spremljeno;
    try {
        const raw = await getSetting(KLJUC);
        spremljeno = raw ? JSON.parse(raw) : null;
    } catch {
        spremljeno = null;
    }
    return spremljeno;
}

export async function getUpdatePolicy() {
    return izracunaj(await ucitaj());
}

export async function prodajaBlokirana() {
    return (await getUpdatePolicy())?.level === 'kriticno';
}

// Odgovor heartbeata. undefined = poslužitelj (stariji) pravilo ne šalje —
// spremljeno se tada ne dira.
export async function setUpdatePolicyFromServer(update) {
    if (update === undefined) return;
    spremljeno = update || null;
    try { await setSetting(KLJUC, spremljeno ? JSON.stringify(spremljeno) : null); } catch { /* ignore */ }
    const p = izracunaj(spremljeno);
    slusaci.forEach((fn) => { try { fn(p); } catch { /* ignore */ } });
}

// Hook za ekrane: trenutno pravilo (null = ažurno). Rok se provjerava i dok
// app radi (svake minute).
export function useUpdatePolicy() {
    const [p, setP] = useState(null);
    useEffect(() => {
        let ziv = true;
        const osvjezi = () => getUpdatePolicy().then((x) => { if (ziv) setP(x); });
        osvjezi();
        const fn = (x) => { if (ziv) setP(x); };
        slusaci.add(fn);
        const t = setInterval(osvjezi, 60 * 1000);
        return () => { ziv = false; slusaci.delete(fn); clearInterval(t); };
    }, []);
    return p;
}
