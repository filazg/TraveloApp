import { defineConfig } from 'vite';

// Domene s kojih nginx prosljeđuje na Vite; bez popisa Vite 6 odbija zahtjev
// ("Blocked request. This host is not allowed"). Isti popis vrijedi i za
// posluženi build (`vite preview`, SPA_MODE=preview na VM-u).

// Dopuštene adrese: testne + one iz PUBLIC_ORIGINS (produkcija i budući
// klijenti, npr. https://booking.krilo.hr) — bez izmjene koda po domeni.
const izOkoline = String(process.env.PUBLIC_ORIGINS || '')
  .split(',')
  .map((o) => { try { return new URL(o.trim()).hostname; } catch { return null; } })
  .filter(Boolean);
const allowedHosts = ['bookingtest.krilo.hr', 'webbookingtest.krilo.hr', ...izOkoline];

export default defineConfig({
  // Poslužuje se na korijenu domene (umjesto stare web prodaje).
  base: '/',
  preview: { allowedHosts },
  server: { allowedHosts },
});
