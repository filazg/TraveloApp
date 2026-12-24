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
  base: '/portal/',
  //base: '/',
  plugins: [react()],
  // Isti popis vrijedi i za posluženi build (`vite preview`).
  preview: {
    allowedHosts,
  },
  server: {
    allowedHosts,
    // Kad se portal otvori preko LAN IP-a (npr. s mobitela), SPA gađa
    // `${origin}/app/...` (kao na serveru gdje nginx `/app` -> gateway). U devu
    // toga nema, pa login puca. Ovaj proxy oponaša nginx: `/app/*` ide na lokalni
    // gateway (5100) uz skidanje `/app` prefiksa. Vrijedi SAMO za `npm run dev`
    // (server), ne za `vite preview`/produkciju — ondje i dalje radi nginx.
    proxy: {
      '/app': {
        target: 'http://localhost:5100',
        changeOrigin: true,
        secure: false,
        rewrite: (p) => p.replace(/^\/app/, ''),
      },
    },
  },
  build: {
    chunkSizeWarningLimit: 1500
  }
})
