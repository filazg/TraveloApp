// Niski zasloni (npr. 1366×768): prodajni ekran zbije praznine da stupcima
// ostane više visine. Visina je u CSS pikselima, dakle nakon prilagodbe prikaza
// (displayScaleService) — 1366×768 ima oko 840, a 1920×1080 oko 990.
export const NIZAK_ZASLON = "@media (max-height: 920px)";
