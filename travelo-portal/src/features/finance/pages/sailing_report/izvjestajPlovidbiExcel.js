import XLSX from "xlsx-js-style";
import {
    C, BOJA_STUPCA, FMT_INT, borders, font,
    aktivniStupci, noviList, zaglavljeDokumenta, celijaZaglavlja, dodajLuke,
} from "../../../sailing/kapetanExcel";

// Excel izvoz izvještaja plovidbi za odabrano razdoblje, u izgledu Excela
// Kapetan modula (sailing/kapetanExcel.js). Tri lista:
//   "Ukupno"         — kao kapetanski pregled, ali zbroj svih obuhvaćenih
//                      polazaka: kategorija, a ispod nje vrste karata
//   "Polasci"        — kapetanski pregled svakog polaska, jedan ispod drugoga
//                      (polazak bez karata dobiva samo naslov i napomenu)
//   "Po vrsti karte" — ravni popis polazak × luka × kategorija × vrsta karte,
//                      s autofilterom
// Ukrcaj (očekivano, validirano, s drugih, na drugom) broji se iz luka koje
// nisu zadnje, iskrcaj iz luka koje nisu prve — kao i u zbrojevima polaska.

const hr = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    return m ? `${m[3]}.${m[2]}.${m[1]}.` : "";
};
const n0 = (x) => Number(x) || 0;
const sirina = (b) => (b.key === "drugdje" ? 15 : 12);

// Luke polaska iz izvještaja u oblik koji očekuje kapetanski pregled.
const lukeZaKapetan = (p) => (p.luke || []).map((l) => ({
    rb: l.rb,
    naziv: l.naziv,
    opis: l.prva ? "Polazište" : l.zadnja ? "Odredište" : "",
    is_first: !!l.prva,
    is_last: !!l.zadnja,
    kategorije: l.kategorije || [],
}));

const naslovPolaska = (p) => `${hr(p.datum)} ${p.polazak} · ${p.linija}`;

// Zbroj svih polazaka po kategoriji i vrsti karte (redoslijed prvog javljanja).
function zbrojKategorija(polasci) {
    const kategorije = new Map();
    const BROJ = ["ocekivano", "validirano", "s_drugih", "drugdje", "iskrcava"];
    const novo = (naziv) => ({ naziv, ...Object.fromEntries(BROJ.map((k) => [k, 0])) });
    for (const p of polasci) {
        for (const l of (p.luke || [])) {
            for (const k of (l.kategorije || [])) {
                const kat = kategorije.get(k.naziv) || { ...novo(k.naziv), vrsteMap: new Map() };
                kategorije.set(k.naziv, kat);
                for (const v of (k.vrste || [])) {
                    const vr = kat.vrsteMap.get(v.naziv) || novo(v.naziv);
                    kat.vrsteMap.set(v.naziv, vr);
                    for (const kljuc of BROJ) {
                        const vrijedi = kljuc === "iskrcava" ? !l.prva : !l.zadnja;
                        if (!vrijedi) continue;
                        vr[kljuc] += n0(v[kljuc]);
                        kat[kljuc] += n0(v[kljuc]);
                    }
                }
            }
        }
    }
    return [...kategorije.values()].map(({ vrsteMap, ...k }) => ({ ...k, vrste: [...vrsteMap.values()] }));
}

/**
 * @param {Array} polasci  odgovor /transactions/sailing_report (data.polasci)
 * @param {object} opts    { od, doD, brodNaziv }
 */
export function buildIzvjestajPlovidbiWorkbook(polasci = [], { od, doD, brodNaziv } = {}) {
    const wb = XLSX.utils.book_new();
    const sKartama = polasci.filter((p) => p.ima_karata);
    const meta = [
        `Razdoblje: ${hr(od)} – ${hr(doD)} · Brod: ${brodNaziv || "svi"}`,
        `Polazaka: ${polasci.length} · s kartama: ${sKartama.length}`,
    ];

    // ---------- List 1: Ukupno ----------
    {
        const kategorije = zbrojKategorija(polasci);
        const luka = { rb: null, naziv: "Sva obuhvaćena putovanja", opis: `${polasci.length} polazaka`, is_first: false, is_last: false, kategorije };
        // Na brodu i kapacitet vrijede za jedan polazak, ne za zbroj razdoblja.
        const stupci = aktivniStupci([luka]).filter((b) => b.key !== "na_brodu");
        const cols = [34, ...stupci.map(sirina)];
        const L = noviList();
        zaglavljeDokumenta(L, "Izvještaj plovidbi · ukupno", meta, cols.length);
        if (kategorije.length) {
            dodajLuke(L, [luka], stupci, cols.length, { kapacitet: false });
        } else {
            L.add([{ v: "Nema karata u odabranom razdoblju.", s: { font: font({ italic: true, color: { rgb: C.muted } }) } }]);
        }
        XLSX.utils.book_append_sheet(wb, L.build(cols), "Ukupno");
    }

    // ---------- List 2: Polasci (kapetanski pregled, jedan ispod drugoga) ----------
    {
        const stupci = aktivniStupci(sKartama.flatMap(lukeZaKapetan));
        const cols = [34, ...stupci.map(sirina), 11, 12];
        const n = cols.length;
        const L = noviList();
        zaglavljeDokumenta(L, "Izvještaj plovidbi · polasci", meta, n);

        const sPolazak = { font: font({ bold: true, sz: 13, color: { rgb: "FFFFFF" } }), fill: { fgColor: { rgb: C.brand } }, alignment: { vertical: "center", indent: 1 } };
        const sPolazakMeta = { font: font({ color: { rgb: "FFFFFF" } }), fill: { fgColor: { rgb: C.brandDark } }, alignment: { vertical: "center", indent: 1 } };
        const prazno = (s) => new Array(n - 1).fill({ v: "", s });

        polasci.forEach((p, i) => {
            L.add([{ v: naslovPolaska(p), s: sPolazak }, ...prazno(sPolazak)], { h: 24, merge: [0, n - 1] });
            L.add([{ v: `${p.relacija || ""} · ${p.brod || "brod nije upisan"}`, s: sPolazakMeta }, ...prazno(sPolazakMeta)], { h: 17, merge: [0, n - 1] });
            const luke = p.ima_karata ? lukeZaKapetan(p) : [];
            if (luke.length) {
                L.add([""], { h: 6 });
                dodajLuke(L, luke, stupci, n);
            } else {
                L.add([{ v: "Nema karata ni validacija.", s: { font: font({ italic: true, color: { rgb: C.muted } }), alignment: { indent: 1 } } }]);
            }
            if (i < polasci.length - 1) L.add([""], { h: 18 });
        });
        XLSX.utils.book_append_sheet(wb, L.build(cols), "Polasci");
    }

    // ---------- List 3: Po vrsti karte (ravno, s filterom) ----------
    {
        const stupci = aktivniStupci(sKartama.flatMap(lukeZaKapetan));
        const cols = [12, 8, 30, 20, 14, 16, 18, 26, ...stupci.map(sirina)];
        const n = cols.length;
        const L = noviList();
        zaglavljeDokumenta(L, "Izvještaj plovidbi · po vrsti karte", meta, n);
        const headerRow = L.add([
            celijaZaglavlja("Datum"), celijaZaglavlja("Polazak"), celijaZaglavlja("Linija"), celijaZaglavlja("Relacija"),
            celijaZaglavlja("Brod"), celijaZaglavlja("Luka"), celijaZaglavlja("Kategorija"), celijaZaglavlja("Vrsta karte"),
            ...stupci.map((b) => celijaZaglavlja(b.label, b.key)),
        ], { h: 28 });

        let zebra = false;
        for (const p of sKartama) {
            for (const luka of lukeZaKapetan(p)) {
                for (const k of luka.kategorije) {
                    for (const v of (k.vrste || [])) {
                        zebra = !zebra;
                        const bg = zebra ? "FFFFFF" : "F8FAFC";
                        const tekst = (val) => ({ v: val, s: { font: font(), fill: { fgColor: { rgb: bg } }, border: borders } });
                        L.add([
                            tekst(hr(p.datum)), tekst(p.polazak), tekst(p.linija), tekst(p.relacija), tekst(p.brod),
                            tekst(`${luka.rb}. ${luka.naziv}`), tekst(k.naziv), tekst(v.naziv),
                            ...stupci.map((b) => {
                                const na = (b.samoAkoNijeZadnja && luka.is_last) || (b.samoAkoNijePrva && luka.is_first);
                                if (na) return { v: "", s: { fill: { fgColor: { rgb: C.naBg } }, border: borders } };
                                const val = n0(v[b.key]);
                                return {
                                    v: val, z: FMT_INT,
                                    s: {
                                        font: font({ color: { rgb: val ? (BOJA_STUPCA[b.key] || C.ink) : "A0AEC0" } }),
                                        fill: { fgColor: { rgb: bg } }, border: borders, alignment: { horizontal: "right", indent: 1 },
                                    },
                                };
                            }),
                        ]);
                    }
                }
            }
        }
        const ws = L.build(cols);
        if (L.rows.length - 1 > headerRow) {
            ws["!autofilter"] = { ref: `${XLSX.utils.encode_cell({ r: headerRow, c: 0 })}:${XLSX.utils.encode_cell({ r: L.rows.length - 1, c: n - 1 })}` };
        }
        XLSX.utils.book_append_sheet(wb, ws, "Po vrsti karte");
    }

    return wb;
}

export const izvjestajPlovidbiFileName = (od, doD) => `izvjestaj_plovidbi_${od}_${doD}.xlsx`;
