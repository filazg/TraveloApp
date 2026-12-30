import { useEffect, useRef } from 'react';

// Razmak prije svakog sljedećeg pokušaja; zadnji vrijedi i za sve daljnje.
export const RAZMACI_MS = [15000, 30000, 60000, 120000, 300000];

// Povlači podatak koji uređaju nedostaje: prvi put odmah, a ako ga ni nakon
// toga nema, ponavlja uz sve duži razmak.
//
// Razmak je nužan. Podatak može nedostajati i kad je dohvat USPIO (uređaju nije
// dodijeljen nijedan aktivan polazak), a svaki završetak dohvata ponovno okida
// provjeru — bez razmaka je uređaj zvao poslužitelj bez prestanka, potrošio
// dopušteni broj poziva i time blokirao i sebe i ostale uređaje.
//
// `kljuc` (token uređaja): kad se promijeni, kreće se ispočetka.
export function useDohvatDokNema({ treba, uTijeku, dohvati, kljuc }) {
    const pokusaji = useRef(0);
    const zadnjiKljuc = useRef(kljuc);
    const dohvatiRef = useRef(dohvati);
    dohvatiRef.current = dohvati;

    useEffect(() => {
        if (zadnjiKljuc.current !== kljuc) {
            zadnjiKljuc.current = kljuc;
            pokusaji.current = 0;
        }
        if (!treba) {
            pokusaji.current = 0;
            return undefined;
        }
        if (uTijeku) return undefined;

        const pokreni = () => {
            pokusaji.current += 1;
            dohvatiRef.current();
        };
        if (pokusaji.current === 0) {
            pokreni();
            return undefined;
        }
        const razmak = RAZMACI_MS[Math.min(pokusaji.current, RAZMACI_MS.length) - 1];
        const t = setTimeout(pokreni, razmak);
        return () => clearTimeout(t);
    }, [treba, uTijeku, kljuc]);
}
