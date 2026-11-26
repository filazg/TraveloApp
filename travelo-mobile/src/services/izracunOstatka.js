import { getSetting, setSetting } from '../db/db';

// "Izračunaj ostatak" — pri gotovinskoj naplati prije izdavanja računa otvara
// se unos iznosa koji kupac daje i prikaz koliko se vraća. Postavka uređaja,
// uključuje se u servisnom izborniku; dok se ne uključi, isključena je.
const KLJUC = 'calculate_change';

export const ucitajIzracunOstatka = async () => (await getSetting(KLJUC)) === '1';

export const spremiIzracunOstatka = (ukljuceno) => setSetting(KLJUC, ukljuceno ? '1' : '0');

// Gotovina se prepoznaje po vrsti plaćanja (G iz portala), ne po nazivu.
export const jeGotovina = (pm) => pm?.payment_type_acr === 'G';
