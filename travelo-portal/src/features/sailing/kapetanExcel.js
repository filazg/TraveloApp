import XLSX from "xlsx-js-style";

// Excel izvoz kapetanskog pregleda plovidbe. Dva lista:
//   "Pregled"        — luka po luka; redak kategorije mjesta (iste brojke kao
//                      kartica na ekranu), a odmah ispod njega vrste karata
//                      koje ga čine (isto što i dijalog "po vrsti")
//   "Po vrsti karte" — ravni popis luka × kategorija × vrsta karte, s
//                      autofilterom, za daljnje slaganje u Excelu
// Brojke su pravi brojevi; nula se prikazuje kao crtica da se tablica lakše
// čita. Stupac koji u luci nema smisla (npr. Očekivano u zadnjoj luci) je
// prazan i zasivljen, kao što ga ni kartica ne prikazuje. Stupci "S drugih
// polazaka" i "Validirano na drugom polasku" izlaze samo ako na plovidbi
// takvih karata ima.

export const C = {
    brand: "175BD0",
    brandDark: "0F3F94",
    ink: "0F172A",
    muted: "64748B",
    border: "D5DDE8",
    headerBg: "EEF2F8",
    catBg: "F5F8FC",
    naBg: "F3F4F6",
    first: "2E7D32",
    firstBg: "E8F5E9",
    last: "175BD0",
    lastBg: "E3ECFA",
    mid: "475569",
    midBg: "EEF1F5",
};

// Boje stupaca kao na ekranu (success / primary / warning / error).
export const BOJA_STUPCA = {
    ocekivano: "2E7D32",
    validirano: "175BD0",
    s_drugih: "B45309",
    drugdje: "B45309",
    iskrcava: "C62828",
    na_brodu: C.ink,
    kapacitet: C.muted,
    popunjenost: C.muted,
};

export const FMT_INT = '#,##0;-#,##0;"–"';
const FMT_PCT = '0%;-0%;"–"';

export const thin = { style: "thin", color: { rgb: C.border } };
export const borders = { top: thin, bottom: thin, left: thin, right: thin };
export const font = (extra = {}) => ({ name: "Calibri", sz: 10, color: { rgb: C.ink }, ...extra });

export const BROJCANI = [
    { key: "ocekivano", label: "Očekivano", samoAkoNijeZadnja: true },
    { key: "validirano", label: "Validirano", samoAkoNijeZadnja: true },
    { key: "s_drugih", label: "S drugih polazaka", samoAkoNijeZadnja: true, opcionalno: true },
    { key: "drugdje", label: "Validirano na drugom polasku", samoAkoNijeZadnja: true, opcionalno: true },
    { key: "iskrcava", label: "Iskrcava se", samoAkoNijePrva: true },
    { key: "na_brodu", label: "Na brodu", samoAkoNijeZadnja: true },
];

const vrijedi = (stupac, luka) =>
    !(stupac.samoAkoNijeZadnja && luka.is_last) && !(stupac.samoAkoNijePrva && luka.is_first);

const n0 = (x) => Number(x) || 0;

// Opcionalni stupci ostaju samo ako se igdje na plovidbi pojavljuju.
export function aktivniStupci(luke) {
    const ima = (key) => luke.some((l) => l.kategorije.some((k) =>
        n0(k[key]) > 0 || (k.vrste || []).some((v) => n0(v[key]) > 0)));
    return BROJCANI.filter((b) => !b.opcionalno || ima(b.key));
}

const bojaLuke = (luka) => (luka.is_first
    ? { fg: C.first, bg: C.firstBg }
    : luka.is_last ? { fg: C.last, bg: C.lastBg } : { fg: C.mid, bg: C.midBg });

/** Mali pomoćnik: list kao niz redaka sa stilom po ćeliji. */
export function noviList() {
    const rows = [];
    const styles = [];
    const heights = [];
    const merges = [];
    return {
        rows, styles, heights, merges,
        add(cells, opts = {}) {
            rows.push(cells.map((c) => (c && typeof c === "object" ? c.v : c)));
            styles.push(cells.map((c) => (c && typeof c === "object" ? c : {})));
            heights.push(opts.h ? { hpt: opts.h } : {});
            if (opts.merge) merges.push({ s: { r: rows.length - 1, c: opts.merge[0] }, e: { r: rows.length - 1, c: opts.merge[1] } });
            return rows.length - 1;
        },
        build(cols) {
            const ws = XLSX.utils.aoa_to_sheet(rows);
            for (let r = 0; r < rows.length; r++) {
                for (let c = 0; c < cols.length; c++) {
                    const st = styles[r][c] || {};
                    if (!st.s) continue;
                    const addr = XLSX.utils.encode_cell({ r, c });
                    if (!ws[addr]) ws[addr] = { t: "s", v: "" };
                    ws[addr].s = st.s;
                    if (st.z && ws[addr].t === "n") ws[addr].z = st.z;
                }
            }
            ws["!cols"] = cols.map((w) => ({ wch: w }));
            ws["!rows"] = heights;
            ws["!merges"] = merges;
            return ws;
        },
    };
}

export function zaglavljeDokumenta(L, naslov, meta, n) {
    const fill = (rgb) => ({ fgColor: { rgb } });
    const prazno = (s) => new Array(n - 1).fill({ v: "", s });
    const sNaslov = { font: font({ bold: true, sz: 16, color: { rgb: "FFFFFF" } }), fill: fill(C.brand), alignment: { vertical: "center", indent: 1 } };
    L.add([{ v: naslov, s: sNaslov }, ...prazno(sNaslov)], { h: 30, merge: [0, n - 1] });
    const sMeta = { font: font({ sz: 10, color: { rgb: "FFFFFF" } }), fill: fill(C.brandDark), alignment: { vertical: "center", indent: 1 } };
    for (const m of meta) L.add([{ v: m, s: sMeta }, ...prazno(sMeta)], { h: 17, merge: [0, n - 1] });
    L.add([""], { h: 8 });
}

export function celijaZaglavlja(label, key) {
    return {
        v: label,
        s: {
            font: font({ bold: true, sz: 9, color: { rgb: BOJA_STUPCA[key] || C.ink } }),
            fill: { fgColor: { rgb: C.headerBg } },
            border: { ...borders, bottom: { style: "medium", color: { rgb: BOJA_STUPCA[key] || C.ink } } },
            alignment: { horizontal: key ? "center" : "left", vertical: "center", wrapText: true, indent: key ? 0 : 1 },
        },
    };
}

/**
 * Blokovi luka jednog polaska (naslov luke, zaglavlje, kategorije i vrste
 * karata ispod njih) — dodaju se u list L. Koristi i izvještaj plovidbi u
 * Financijama, koji ovako slaže polaske jedan ispod drugoga.
 */
export function dodajLuke(L, luke, stupci, n, { kapacitet = true } = {}) {
    const extra = kapacitet ? [{ key: "kapacitet", label: "Kapacitet" }, { key: "popunjenost", label: "Popunjenost" }] : [];
    luke.forEach((luka, li) => {
        const { fg, bg } = bojaLuke(luka);
        const sLuka = {
            font: font({ bold: true, sz: 12, color: { rgb: fg } }),
            fill: { fgColor: { rgb: bg } },
            border: { left: { style: "thick", color: { rgb: fg } }, top: thin, bottom: thin },
            alignment: { vertical: "center", indent: 1 },
        };
        const sOpis = { ...sLuka, font: font({ sz: 9, color: { rgb: C.muted } }), border: { top: thin, bottom: thin }, alignment: { vertical: "center", horizontal: "right" } };
        L.add([
            { v: luka.rb != null ? `${luka.rb}. ${luka.naziv}` : luka.naziv, s: sLuka },
            { v: luka.opis || "", s: sOpis },
            ...new Array(n - 2).fill({ v: "", s: sOpis }),
        ], { h: 24, merge: [1, n - 1] });

        L.add([
            celijaZaglavlja("Kategorija / vrsta karte"),
            ...stupci.map((b) => celijaZaglavlja(b.label, b.key)),
            ...extra.map((e) => celijaZaglavlja(e.label, e.key)),
        ], { h: 28 });

        for (const k of luka.kategorije) {
            const kap = luka.is_last ? null : n0(k.kapacitet);
            const naBrodu = n0(k.na_brodu);
            const sKatNaziv = { font: font({ bold: true }), fill: { fgColor: { rgb: C.catBg } }, border: borders, alignment: { indent: 1 } };
            const broj = (val, key, na, bold = true, fillRgb = C.catBg) => (na
                ? { v: "", s: { fill: { fgColor: { rgb: C.naBg } }, border: borders } }
                : {
                    v: val, z: key === "popunjenost" ? FMT_PCT : FMT_INT,
                    s: {
                        font: font({ bold, color: { rgb: val ? (BOJA_STUPCA[key] || C.ink) : "A0AEC0" } }),
                        fill: { fgColor: { rgb: fillRgb } }, border: borders, alignment: { horizontal: "right", indent: 1 },
                    },
                });
            L.add([
                { v: k.naziv, s: sKatNaziv },
                ...stupci.map((b) => broj(n0(k[b.key]), b.key, !vrijedi(b, luka))),
                ...(kapacitet ? [
                    broj(kap ?? "", "kapacitet", luka.is_last),
                    broj(kap ? naBrodu / kap : 0, "popunjenost", luka.is_last),
                ] : []),
            ]);

            for (const v of k.vrste || []) {
                L.add([
                    { v: v.naziv, s: { font: font({ color: { rgb: "334155" } }), border: borders, alignment: { indent: 3 } } },
                    ...stupci.map((b) => broj(n0(v[b.key]), b.key, !vrijedi(b, luka), false, "FFFFFF")),
                    ...extra.map(() => ({ v: "", s: { border: borders } })),
                ]);
            }
        }
        if (li < luke.length - 1) L.add([""], { h: 12 });
    });
}

/**
 * @param {object} p
 * @param {string} p.naslov     npr. "9602 · Split - Hvar - Vis"
 * @param {string[]} p.meta     retci ispod naslova
 * @param {Array} p.luke        [{ rb, naziv, opis, is_first, is_last,
 *                                 kategorije: [{ naziv, kapacitet, ocekivano, validirano, s_drugih, drugdje, iskrcava, na_brodu,
 *                                                vrste: [{ naziv, ...isti brojevi }] }] }]
 */
export function buildKapetanWorkbook({ naslov, meta = [], luke = [] }) {
    const wb = XLSX.utils.book_new();
    const stupci = aktivniStupci(luke);

    // ---------- List 1: Pregled ----------
    {
        // Kategorija / vrsta | brojčani stupci | Kapacitet | Popunjenost
        const cols = [34, ...stupci.map((b) => (b.key === "drugdje" ? 15 : 12)), 11, 12];
        const n = cols.length;
        const L = noviList();
        zaglavljeDokumenta(L, `Kapetanski pregled · ${naslov}`, meta, n);

        dodajLuke(L, luke, stupci, n);

        const ws = L.build(cols);
        XLSX.utils.book_append_sheet(wb, ws, "Pregled");
    }

    // ---------- List 2: Po vrsti karte ----------
    {
        const cols = [5, 18, 20, 30, ...stupci.map((b) => (b.key === "drugdje" ? 15 : 12))];
        const n = cols.length;
        const L = noviList();
        zaglavljeDokumenta(L, `Po vrsti karte · ${naslov}`, meta, n);
        const headerRow = L.add([
            celijaZaglavlja("Rb."), celijaZaglavlja("Luka"), celijaZaglavlja("Kategorija"), celijaZaglavlja("Vrsta karte"),
            ...stupci.map((b) => celijaZaglavlja(b.label, b.key)),
        ], { h: 28 });

        let ima = false;
        let zebra = false;
        for (const luka of luke) {
            for (const k of luka.kategorije) {
                for (const v of k.vrste || []) {
                    ima = true;
                    zebra = !zebra;
                    const bg = zebra ? "FFFFFF" : "F8FAFC";
                    const tekst = (val, extraS = {}) => ({ v: val, s: { font: font(), fill: { fgColor: { rgb: bg } }, border: borders, ...extraS } });
                    L.add([
                        tekst(luka.rb, { alignment: { horizontal: "center" } }),
                        tekst(luka.naziv),
                        tekst(k.naziv),
                        tekst(v.naziv),
                        ...stupci.map((b) => (vrijedi(b, luka)
                            ? {
                                v: n0(v[b.key]), z: FMT_INT,
                                s: {
                                    font: font({ color: { rgb: n0(v[b.key]) ? (BOJA_STUPCA[b.key] || C.ink) : "A0AEC0" } }),
                                    fill: { fgColor: { rgb: bg } }, border: borders, alignment: { horizontal: "right", indent: 1 },
                                },
                            }
                            : { v: "", s: { fill: { fgColor: { rgb: C.naBg } }, border: borders } })),
                    ]);
                }
            }
        }
        if (!ima) {
            L.add(["", { v: "Nema karata na ovoj plovidbi.", s: { font: font({ italic: true, color: { rgb: C.muted } }) } }]);
        }

        const ws = L.build(cols);
        ws["!autofilter"] = {
            ref: `${XLSX.utils.encode_cell({ r: headerRow, c: 0 })}:${XLSX.utils.encode_cell({ r: L.rows.length - 1, c: n - 1 })}`,
        };
        XLSX.utils.book_append_sheet(wb, ws, "Po vrsti karte");
    }

    return wb;
}

export function kapetanFileName(sailing = {}) {
    const dat = String(sailing.departure_planed || "")
        .replace(/[^\d]+/g, "-")
        .replace(/^-|-$/g, "");
    return `kapetanski_pregled_${sailing.line_code || "linija"}_${dat || "polazak"}.xlsx`;
}
