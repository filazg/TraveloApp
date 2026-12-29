// Okoline za izbor u postavkama sustava — iste kao na mobilnoj
// (travelo-mobile/src/api/config.js). Lokalni razvoj (localhost, LAN) se NE
// nudi, upisuje se ručno. Adresa je uvijek gateway s /app.
export const OKOLINE = [
  { key: "test", label: "Test", url: "https://bookingtest.krilo.hr/app" },
  { key: "prod", label: "Produkcija", url: "https://booking.krilo.hr/app" },
];

export const RUCNO = { key: "rucno", label: "Ručni unos", url: "npr. lokalni poslužitelj" };

const bezKosice = (u) => String(u || "").trim().replace(/\/+$/, "").toLowerCase();

// Okolina za adresu poslužitelja; null = ručno upisana (npr. lokalni razvoj).
export const okolinaZa = (url) => OKOLINE.find((o) => bezKosice(o.url) === bezKosice(url)) || null;
