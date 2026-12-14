// Kartični povrat koji je terminal odobrio, a storno račun nakon toga nije
// spremljen. Novac je već vraćen, pa se ponovljeni storno mora dovršiti BEZ
// nove kartične transakcije — inače bi kupac dobio novac dvaput.
// Zapis živi u localStorageu (preživi restart deska) dok storno ne uspije.

const PREFIKS = "travelo_izvrseni_povrat:";

export const kljucRacuna = (invoiceUuid) => `racun:${invoiceUuid}`;
export const kljucKarte = (ticketUuid) => `karta:${ticketUuid}`;

export function zapamtiPovrat(kljucevi, zapis) {
    const vrijednost = JSON.stringify({ ...zapis, vrijeme: new Date().toISOString() });
    for (const k of kljucevi) {
        try { localStorage.setItem(PREFIKS + k, vrijednost); } catch (e) { console.error("zapamtiPovrat", e); }
    }
}

export function nadjiPovrat(kljuc) {
    try {
        const raw = localStorage.getItem(PREFIKS + kljuc);
        return raw ? JSON.parse(raw) : null;
    } catch {
        return null;
    }
}

export function obrisiPovrat(kljucevi) {
    for (const k of kljucevi) {
        try { localStorage.removeItem(PREFIKS + k); } catch { /* ignore */ }
    }
}

export function opisPovrata(zapis) {
    const p = zapis?.paymentData || {};
    const iznos = Number(zapis?.iznos || 0).toFixed(2);
    const dijelovi = [`${iznos} €`];
    if (p.transactionNumber) dijelovi.push(`transakcija ${p.transactionNumber}`);
    if (p.authCode) dijelovi.push(`auth ${p.authCode}`);
    return dijelovi.join(", ");
}

export function porukaNespremljenogStorna(zapis, razlog, sto = "storno račun") {
    return `POZOR: novac je VRAĆEN na karticu (${opisPovrata(zapis)}), ali ${sto} nije spremljen` +
        `${razlog ? ` (${razlog})` : ""}. Ponovite storno — povrat na karticu se NEĆE ponoviti, ` +
        `desk će samo dovršiti storno.`;
}
