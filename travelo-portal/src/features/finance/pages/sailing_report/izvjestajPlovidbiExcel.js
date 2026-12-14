import XLSX from "xlsx-js-style";

// Excel izvoz izvještaja plovidbi za odabrano razdoblje. Tri lista:
//   "Polasci"          — red po polasku (i bez putnika), s ukupnim retkom
//   "Po vrsti karte"   — polazak × luka × kategorija × vrsta karte (autofilter)
//   "Ukupno po vrsti"  — zbroj razdoblja po kategoriji i vrsti karte
// Stilovi prate Excel Kapetan modula (sailing/kapetanExcel.js).

const C = { brand: "175BD0", brandDark: "0F3F94", ink: "0F172A", border: "D5DDE8", headerBg: "EEF2F8", zebra: "F8FAFC", total: "E3ECFA" };
const BOJA = { ocekivano: "2E7D32", validirano: "175BD0", s_drugih: "B45309", drugdje: "B45309", iskrcava: "C62828", na_brodu: C.ink };
const FMT = '#,##0;-#,##0;"–"';
const thin = { style: "thin", color: { rgb: C.border } };
const borders = { top: thin, bottom: thin, left: thin, right: thin };
const font = (x = {}) => ({ name: "Calibri", sz: 10, color: { rgb: C.ink }, ...x });

const hr = (iso) => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
    return m ? `${m[3]}.${m[2]}.${m[1]}.` : "";
};

const BROJEVI = [
    { key: "ocekivano", label: "Očekivano" },
    { key: "validirano", label: "Validirano" },
    { key: "s_drugih", label: "S drugih polazaka" },
    { key: "drugdje", label: "Validirano na drugom polasku" },
    { key: "iskrcava", label: "Iskrcava se" },
];

// List iz redaka; svaka ćelija je vrijednost ili { v, s, z }.
function list(cols, redci, { naslov, meta = [], autofilter = false }) {
    const n = cols.length;
    const rows = [];
    const stilovi = [];
    const visine = [];
    const spoji = [];
    const dodaj = (cells, h, merge) => {
        rows.push(cells.map((c) => (c && typeof c === "object" ? c.v : c)));
        stilovi.push(cells.map((c) => (c && typeof c === "object" ? c : {})));
        visine.push(h ? { hpt: h } : {});
        if (merge) spoji.push({ s: { r: rows.length - 1, c: 0 }, e: { r: rows.length - 1, c: n - 1 } });
    };
    const sNaslov = { font: font({ bold: true, sz: 16, color: { rgb: "FFFFFF" } }), fill: { fgColor: { rgb: C.brand } }, alignment: { vertical: "center", indent: 1 } };
    const sMeta = { font: font({ color: { rgb: "FFFFFF" } }), fill: { fgColor: { rgb: C.brandDark } }, alignment: { vertical: "center", indent: 1 } };
    dodaj([{ v: naslov, s: sNaslov }, ...new Array(n - 1).fill({ v: "", s: sNaslov })], 30, true);
    for (const m of meta) dodaj([{ v: m, s: sMeta }, ...new Array(n - 1).fill({ v: "", s: sMeta })], 17, true);
    dodaj([""], 8);
    const zaglavlje = rows.length;
    dodaj(cols.map((c) => ({
        v: c.label,
        s: {
            font: font({ bold: true, sz: 9, color: { rgb: BOJA[c.key] || C.ink } }),
            fill: { fgColor: { rgb: C.headerBg } },
            border: { ...borders, bottom: { style: "medium", color: { rgb: BOJA[c.key] || C.ink } } },
            alignment: { horizontal: c.num ? "center" : "left", vertical: "center", wrapText: true, indent: c.num ? 0 : 1 },
        },
    })), 30);
    redci.forEach((r, i) => {
        const ukupno = r.__ukupno;
        const bg = ukupno ? C.total : (i % 2 ? C.zebra : "FFFFFF");
        dodaj(cols.map((c) => {
            const v = r[c.key];
            return {
                v: v ?? "",
                z: c.num ? FMT : undefined,
                s: {
                    font: font({ bold: !!ukupno, color: { rgb: c.num && v ? (BOJA[c.key] || C.ink) : (c.num ? "A0AEC0" : C.ink) } }),
                    fill: { fgColor: { rgb: bg } },
                    border: ukupno ? { ...borders, top: { style: "medium", color: { rgb: C.brand } } } : borders,
                    alignment: c.num ? { horizontal: "right", indent: 1 } : { indent: 1 },
                },
            };
        }));
    });

    const ws = XLSX.utils.aoa_to_sheet(rows);
    for (let r = 0; r < rows.length; r++) {
        for (let c = 0; c < n; c++) {
            const st = stilovi[r][c] || {};
            if (!st.s) continue;
            const addr = XLSX.utils.encode_cell({ r, c });
            if (!ws[addr]) ws[addr] = { t: "s", v: "" };
            ws[addr].s = st.s;
            if (st.z && ws[addr].t === "n") ws[addr].z = st.z;
        }
    }
    ws["!cols"] = cols.map((c) => ({ wch: c.w || 12 }));
    ws["!rows"] = visine;
    ws["!merges"] = spoji;
    if (autofilter && redci.length) {
        ws["!autofilter"] = { ref: `${XLSX.utils.encode_cell({ r: zaglavlje, c: 0 })}:${XLSX.utils.encode_cell({ r: rows.length - 1, c: n - 1 })}` };
    }
    return ws;
}

/**
 * @param {Array} polasci  odgovor /transactions/sailing_report (data.polasci)
 * @param {object} opts    { od, doD, brodNaziv }
 */
export function buildIzvjestajPlovidbiWorkbook(polasci = [], { od, doD, brodNaziv } = {}) {
    const wb = XLSX.utils.book_new();
    const meta = [
        `Razdoblje: ${hr(od)} – ${hr(doD)} · Brod: ${brodNaziv || "svi"}`,
        `Polazaka: ${polasci.length} · s kartama: ${polasci.filter((p) => p.ima_karata).length}`,
    ];

    // 1) Polasci
    const ukupno = { __ukupno: true, datum: "UKUPNO" };
    for (const b of BROJEVI) ukupno[b.key] = polasci.reduce((z, p) => z + (Number(p.ukupno?.[b.key]) || 0), 0);
    XLSX.utils.book_append_sheet(wb, list([
        { key: "datum", label: "Datum", w: 12 },
        { key: "polazak", label: "Polazak", w: 9 },
        { key: "linija", label: "Linija", w: 34 },
        { key: "relacija", label: "Relacija", w: 24 },
        { key: "brod", label: "Brod", w: 16 },
        ...BROJEVI.map((b) => ({ ...b, num: true, w: b.key === "drugdje" ? 16 : 12 })),
    ], [
        ...polasci.map((p) => ({
            datum: hr(p.datum), polazak: p.polazak, linija: p.linija, relacija: p.relacija, brod: p.brod,
            ...Object.fromEntries(BROJEVI.map((b) => [b.key, Number(p.ukupno?.[b.key]) || 0])),
        })),
        ukupno,
    ], { naslov: "Izvještaj plovidbi · polasci", meta }), "Polasci");

    // 2) Po vrsti karte (ravno, s filtrom)
    const ravno = [];
    for (const p of polasci) {
        for (const l of (p.luke || [])) {
            for (const k of (l.kategorije || [])) {
                for (const v of (k.vrste || [])) {
                    ravno.push({
                        datum: hr(p.datum), polazak: p.polazak, linija: p.linija, relacija: p.relacija, brod: p.brod,
                        luka: `${l.rb}. ${l.naziv}`, kategorija: k.naziv, vrsta: v.naziv,
                        ocekivano: l.zadnja ? null : v.ocekivano,
                        validirano: l.zadnja ? null : v.validirano,
                        s_drugih: l.zadnja ? null : v.s_drugih,
                        drugdje: l.zadnja ? null : v.drugdje,
                        iskrcava: l.prva ? null : v.iskrcava,
                        na_brodu: l.zadnja ? null : v.na_brodu,
                    });
                }
            }
        }
    }
    XLSX.utils.book_append_sheet(wb, list([
        { key: "datum", label: "Datum", w: 12 },
        { key: "polazak", label: "Polazak", w: 9 },
        { key: "linija", label: "Linija", w: 30 },
        { key: "relacija", label: "Relacija", w: 22 },
        { key: "brod", label: "Brod", w: 14 },
        { key: "luka", label: "Luka", w: 14 },
        { key: "kategorija", label: "Kategorija", w: 18 },
        { key: "vrsta", label: "Vrsta karte", w: 26 },
        ...BROJEVI.map((b) => ({ ...b, num: true, w: b.key === "drugdje" ? 16 : 12 })),
        { key: "na_brodu", label: "Na brodu", num: true, w: 11 },
    ], ravno, { naslov: "Izvještaj plovidbi · po vrsti karte", meta, autofilter: true }), "Po vrsti karte");

    // 3) Ukupno po kategoriji i vrsti karte (ukrcaj iz luka koje nisu zadnje,
    //    iskrcaj u lukama koje nisu prve — kao i zbrojevi po polasku).
    const zbir = new Map();
    for (const p of polasci) {
        for (const l of (p.luke || [])) {
            for (const k of (l.kategorije || [])) {
                for (const v of (k.vrste || [])) {
                    const kljuc = `${k.naziv}|${v.naziv}`;
                    const z = zbir.get(kljuc) || { kategorija: k.naziv, vrsta: v.naziv, ocekivano: 0, validirano: 0, s_drugih: 0, drugdje: 0, iskrcava: 0 };
                    if (!l.zadnja) { z.ocekivano += v.ocekivano; z.validirano += v.validirano; z.s_drugih += v.s_drugih; z.drugdje += v.drugdje; }
                    if (!l.prva) z.iskrcava += v.iskrcava;
                    zbir.set(kljuc, z);
                }
            }
        }
    }
    const zbirRedci = [...zbir.values()].sort((a, b) => (a.kategorija + a.vrsta).localeCompare(b.kategorija + b.vrsta));
    const zbirUkupno = { __ukupno: true, kategorija: "UKUPNO" };
    for (const b of BROJEVI) zbirUkupno[b.key] = zbirRedci.reduce((t, r) => t + r[b.key], 0);
    XLSX.utils.book_append_sheet(wb, list([
        { key: "kategorija", label: "Kategorija", w: 20 },
        { key: "vrsta", label: "Vrsta karte", w: 30 },
        ...BROJEVI.map((b) => ({ ...b, num: true, w: b.key === "drugdje" ? 16 : 12 })),
    ], [...zbirRedci, zbirUkupno], { naslov: "Izvještaj plovidbi · ukupno po vrsti karte", meta }), "Ukupno po vrsti");

    return wb;
}

export const izvjestajPlovidbiFileName = (od, doD) => `izvjestaj_plovidbi_${od}_${doD}.xlsx`;
