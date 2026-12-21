// Država kupca/prodavatelja u ISO 3166-1 alpha-2 kod.
//
// Na računu se država sprema onako kako je došla iz kanala: desk, mobile,
// adresar i web šalju naziv ("Hrvatska"), stariji zapisi kod ("HR"). E-račun
// (YesCor UBL) traži ISO kod — i u adresi (BR-CL-14) i kao prefiks PDV broja
// (BR-CO-09) — pa se ovdje sve svodi na kod. Nepoznata vrijednost → zadano
// (HR), uz zapis u log.
const DRZAVE = require("./countries");

const DODATNO = {
    "republika hrvatska": "HR",
    "rh": "HR",
    "croatia": "HR",
    "hrvaška": "HR",
};

function drzavaIso(v, zadano = "HR") {
    const s = String(v || "").trim();
    if (!s) return zadano;
    if (/^[A-Za-z]{2}$/.test(s)) return s.toUpperCase() === "EL" ? "GR" : s.toUpperCase();
    const n = s.toLowerCase();
    const r = DRZAVE.find(([, hr, en]) => hr.toLowerCase() === n || en.toLowerCase() === n);
    if (r) return r[0];
    if (DODATNO[n]) return DODATNO[n];
    console.log(`[drzavaIso] nepoznata država "${s}" — koristim ${zadano}`);
    return zadano;
}

module.exports = { drzavaIso };
