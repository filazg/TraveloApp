import { NativeEventEmitter, NativeModules } from 'react-native';

// Validacije između skenera u istoj lokalnoj mreži (UDP broadcast, nativni
// modul LanSync). Dopuna poslužitelju: radi i kad interneta nema, dok god su
// uređaji na istom routeru. Poruke potpisuje i provjerava nativni modul
// ključem tvrtke (basicData.lan_sync_key) — ovdje stiže samo provjereni JSON.
//
// Ponovljena poruka (netko je snimi i pošalje opet) ne radi štetu: nosi
// stvarnu, već obavljenu validaciju, pa ne treba provjera vremena — koja bi na
// uređaju s krivim satom ionako odbacila ispravne poruke.
const { LanSync } = NativeModules;
const PORT = 47321;

let pretplata = null;
let mojId = null;
let aktivan = false;

export async function pokreniLanSync({ kljuc, uredajId, naValidaciju }) {
    zaustaviLanSync();
    if (!LanSync || !kljuc) return false;
    try {
        await LanSync.start(PORT, String(kljuc));
    } catch (e) {
        console.log('[lan-sync] pokretanje nije uspjelo:', e?.message || e);
        return false;
    }
    mojId = uredajId || null;
    pretplata = new NativeEventEmitter(LanSync).addListener('LanSyncPoruka', (json) => {
        try {
            const p = JSON.parse(json);
            if (!p || (mojId && p.d === mojId)) return; // vlastita poruka (broadcast se vrati i pošiljatelju)
            if (p.t === 'validacija') naValidaciju?.(p);
        } catch (_) { /* neispravna poruka */ }
    });
    aktivan = true;
    console.log('[lan-sync] pokrenut na portu', PORT);
    return true;
}

export function zaustaviLanSync() {
    aktivan = false;
    try { pretplata?.remove?.(); } catch (_) { /* već uklonjeno */ }
    pretplata = null;
    try { LanSync?.stop?.(); } catch (_) { /* nije pokrenut */ }
}

// Javi ostalim skenerima da je karta validirana na ovom uređaju.
export function javiValidaciju(v) {
    if (!aktivan || !LanSync) return;
    try {
        LanSync.send(JSON.stringify({ t: 'validacija', d: mojId, ...v }));
    } catch (e) {
        console.log('[lan-sync] slanje nije uspjelo:', e?.message || e);
    }
}
