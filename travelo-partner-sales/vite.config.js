import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// Dopuštene adrese: testne + one iz PUBLIC_ORIGINS (produkcija i budući
// klijenti, npr. https://booking.krilo.hr) — bez izmjene koda po domeni.
const izOkoline = String(process.env.PUBLIC_ORIGINS || '')
  .split(',')
  .map((o) => { try { return new URL(o.trim()).hostname; } catch { return null; } })
  .filter(Boolean);
const allowedHosts = ['bookingtest.krilo.hr', ...izOkoline];

export default defineConfig({
  // Aplikacija se poslužuje pod /partner-sale/. Base mora stajati ovdje, a ne
  // samo kao argument pri pokretanju: u build se upisuju putanje do resursa i
  // BASE_URL koji router uzima za basename. S base '/' izgrađeni index traži
  // /assets/... — ondje stoji web prodaja, pa je stranica ostajala prazna.
  base: '/partner-sale/',
  plugins: [react()],
  // Isti popis vrijedi i za posluženi build (`vite preview`).
  preview: {
    allowedHosts,
  },
  server: {
    allowedHosts,
  },
  build: {
    chunkSizeWarningLimit: 1500,
  },
})
