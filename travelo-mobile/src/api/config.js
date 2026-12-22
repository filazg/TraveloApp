// Gateway base URL for the mobile app. Persisted per-device in SQLite after
// first successful pairing — the default below is just a hint shown in
// PairingScreen for fresh devices.
export const DEFAULT_GATEWAY_URL = 'https://bookingtest.krilo.hr/app';

// Okoline za izbor na ekranu uparivanja. Lokalni razvoj (localhost, LAN) se
// NE nudi — upisuje se ručno. Adresa je uvijek gateway s /app.
export const OKOLINE = [
    { key: 'test', label: 'Test', url: 'https://bookingtest.krilo.hr/app' },
    { key: 'prod', label: 'Produkcija', url: 'https://booking.krilo.hr/app' },
];

const bezKosice = (u) => String(u || '').trim().replace(/\/+$/, '').toLowerCase();

// Okolina za adresu poslužitelja; null = ručno upisana (npr. lokalni razvoj).
export const okolinaZa = (url) => OKOLINE.find((o) => bezKosice(o.url) === bezKosice(url)) || null;

// Endpoints (paths are concatenated with gateway URL).
export const ENDPOINTS = {
    // Pairing: returns { token } on success.
    terminalLogin: '/terminal_auth/login/terminalLogin',
    // Zero-touch: po serijskom broju vraća {mode:'auto', token, tid} ili {mode:'manual', tid}.
    terminalCheckPairing: '/terminal_auth/login/terminalCheckPairing',
    // Tiha obnova access tokena — body {refresh_token} → {token, refresh_token} (rotira refresh).
    terminalRefresh: '/terminal_auth/login/terminalRefresh',
    // Heartbeat: javi TID + verziju aplikacije pri pokretanju (zadnje stanje po uređaju).
    terminalReport: '/terminal_auth/login/terminalReport',
    // Master data sync (requires Authorization header with token).
    basicData: '/terminals/terminal/basic_data',
    transportData: '/terminals/terminal/transport_data',
    // POS sale — forwards to transactions-service /finalize_terminal_sale.
    finalizeSale: '/terminals/terminal/finalize_sale',
    // Validacija — povuci sve karte za odabrani polazak (svi prodajni kanali).
    voyageTickets: '/terminals/terminal/voyage_tickets',
    // Validacija — označi kartu validiranom.
    validateTicket: '/terminals/terminal/validate_ticket',
    // Adresar kupaca — sync iz invoices.
    buyers: '/terminals/terminal/buyers',
    // Centralni adresar kupaca — sync iz backoffice adresara (data je NIZ).
    addressbook: '/terminals/terminal/addressbook',
    // Provjera OIB-a u Sudskom registru (proxy → backoffice /sudreg).
    sudreg: '/terminals/terminal/sudreg',
    // SEOP provjera otočne iskaznice (proxy → akd-service).
    checkIslandCard: '/terminals/terminal/check_island_card',
    // Storno karata — proxy na transactions /cancel_tickets.
    cancelTickets: '/terminals/terminal/cancel_tickets',
    // Provjera prije storna — je li karta validirana na ukrcaju (transactions
    // /storno_check). Odbijeni pokušaj poslužitelj sam upisuje u Kontrolu.
    stornoCheck: '/terminals/terminal/storno_check',
    // Pokušaj storna izvan roka — samo zapis u Kontrolu (transactions /storno_attempt).
    stornoAttempt: '/terminals/terminal/storno_attempt',
    // Ispis kopije karte — poslužitelj vraća redni broj kopije i tri znaka.
    ticketCopyPrint: '/terminals/terminal/ticket_copy_print',
    // Smjene — upsert (POST) + lista (GET).
    shift: '/terminals/terminal/shift',
    shifts: '/terminals/terminal/shifts',
};

// Today's date as "DD/MM/YYYY" — matches the string format stored in routes.departure_date.
export const todayDmy = () => {
    const d = new Date();
    const pad = (n) => String(n).padStart(2, '0');
    return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`;
};
