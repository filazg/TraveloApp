import XLSX from "xlsx-js-style";

// Excel izvoz kapetanskog pregleda plovidbe. Dva lista:
//   "Pregled"        — luka po luka, redak po kategoriji mjesta (iste brojke
//                      kao kartice na ekranu)
//   "Po vrsti karte" — ravni popis luka × kategorija × vrsta karte, s
//                      autofilterom, za daljnje slaganje u Excelu
// Brojke su pravi brojevi, ne tekst. Stupac koji u luci nema smisla (npr.
// Očekivano u zadnjoj luci) ostaje prazan, kao što ga ni kartica ne prikazuje.
// Stilovi prate izvoz pregleda karata (finance/pages/tickets/karteExcel.js).

const ACCENT = "175BD0";
const BAND = "DCE6F7";
const HEADER_BG = "E8EDF5";
const BORDER = "C7D2E0";
const FMT_INT = "#,##0";

const thin = { style: "thin", color: { rgb: BORDER } };
const allBorders = { top: thin, bottom: thin, left: thin, right: thin };

const sTitle = { font: { bold: true, sz: 15, color: { rgb: "0F172A" } }, alignment: { vertical: "center" } };
const sMeta = { font: { sz: 10, color: { rgb: "64748B" } } };
const sHeader = {
    font: { bold: true, sz: 11, color: { rgb: "0F172A" } },
    fill: { fgColor: { rgb: HEADER_BG } },
    border: allBorders,
    alignment: { vertical: "center", horizontal: "center", wrapText: true },
};
const sBand = { font: { bold: true, sz: 10, color: { rgb: "0F172A" } }, fill: { fgColor: { rgb: BAND } }, border: allBorders };
const sCell = { font: { sz: 10 }, border: allBorders };
const sTotal = { font: { bold: true, sz: 10 }, border: { ...allBorders, top: { style: "medium", color: { rgb: ACCENT } } } };

// Brojčani stupci, isti redoslijed kao u dijalogu "po vrsti".
export const BROJCANI = [
    { key: "ocekivano", label: "Očekivano", samoAkoNijeZadnja: true },
    { key: "validirano", label: "Validirano", samoAkoNijeZadnja: true },
    { key: "s_drugih", label: "S drugih polazaka", samoAkoNijeZadnja: true },
    { key: "drugdje", label: "Validirano na drugom polasku", samoAkoNijeZadnja: true },
    { key: "iskrcava", label: "Iskrcava se", samoAkoNijePrva: true },
    { key: "na_brodu", label: "Na brodu", samoAkoNijeZadnja: true },
];

const vrijediZaLuku = (stupac, luka) =>
    !(stupac.samoAkoNijeZadnja && luka.is_last) && !(stupac.samoAkoNijePrva && luka.is_first);

function stiliziraj(ws, rows, kinds, n, prviBrojcani) {
    const styleFor = { title: sTitle, meta: sMeta, header: sHeader, band: sBand, cell: sCell, total: sTotal };
    for (let r = 0; r < rows.length; r++) {
        const kind = kinds[r];
        if (kind === "blank") continue;
        const sirina = kind === "title" || kind === "meta" ? 1 : n;
        for (let c = 0; c < sirina; c++) {
            const addr = XLSX.utils.encode_cell({ r, c });
            if (!ws[addr]) ws[addr] = { t: "s", v: "" };
            let s = styleFor[kind];
            if (["cell", "total", "band"].includes(kind) && c >= prviBrojcani) {
                s = { ...s, alignment: { horizontal: "right" } };
                if (ws[addr].t === "n") ws[addr].z = FMT_INT;
            }
            ws[addr].s = s;
        }
    }
    ws["!rows"] = rows.map((_, r) => (kinds[r] === "title" ? { hpt: 22 } : kinds[r] === "header" ? { hpt: 30 } : {}));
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

    // ---------- List 1: Pregled ----------
    {
        const cols = [
            { label: "Luka", w: 22 },
            { label: "Kategorija", w: 20 },
            ...BROJCANI.map((b) => ({ label: b.label, w: b.key === "drugdje" ? 16 : 12 })),
            { label: "Kapacitet", w: 11 },
        ];
        const n = cols.length;
        const rows = [];
        const kinds = [];
        const push = (row, kind) => { rows.push(row); kinds.push(kind); };
        const blank = () => new Array(n).fill("");

        push([`Kapetanski pregled — ${naslov}`, ...new Array(n - 1).fill("")], "title");
        for (const m of meta) push([m, ...new Array(n - 1).fill("")], "meta");
        push(blank(), "blank");
        const headerRow = rows.length;
        push(cols.map((c) => c.label), "header");

        for (const luka of luke) {
            const rb = blank();
            rb[0] = `${luka.rb}. ${luka.naziv}`;
            rb[1] = luka.opis || "";
            push(rb, "band");
            for (const k of luka.kategorije) {
                const r = blank();
                r[0] = luka.naziv;
                r[1] = k.naziv;
                BROJCANI.forEach((b, i) => {
                    if (vrijediZaLuku(b, luka)) r[2 + i] = Number(k[b.key]) || 0;
                });
                if (!luka.is_last) r[n - 1] = Number(k.kapacitet) || 0;
                push(r, "cell");
            }
        }

        const ws = XLSX.utils.aoa_to_sheet(rows);
        stiliziraj(ws, rows, kinds, n, 2);
        ws["!cols"] = cols.map((c) => ({ wch: c.w }));
        ws["!merges"] = rows
            .map((_, r) => r)
            .filter((r) => kinds[r] === "title" || kinds[r] === "meta")
            .map((r) => ({ s: { r, c: 0 }, e: { r, c: n - 1 } }));
        ws["!freeze"] = { xSplit: 0, ySplit: headerRow + 1 };
        XLSX.utils.book_append_sheet(wb, ws, "Pregled");
    }

    // ---------- List 2: Po vrsti karte ----------
    {
        const cols = [
            { label: "Rb.", w: 5 },
            { label: "Luka", w: 22 },
            { label: "Kategorija", w: 20 },
            { label: "Vrsta karte", w: 30 },
            ...BROJCANI.map((b) => ({ label: b.label, w: b.key === "drugdje" ? 16 : 12 })),
        ];
        const n = cols.length;
        const prvi = 4;
        const rows = [];
        const kinds = [];
        const push = (row, kind) => { rows.push(row); kinds.push(kind); };
        const blank = () => new Array(n).fill("");

        push([`Kapetanski pregled po vrsti karte — ${naslov}`, ...new Array(n - 1).fill("")], "title");
        for (const m of meta) push([m, ...new Array(n - 1).fill("")], "meta");
        push(blank(), "blank");
        const headerRow = rows.length;
        push(cols.map((c) => c.label), "header");

        let ima = false;
        for (const luka of luke) {
            for (const k of luka.kategorije) {
                if (!k.vrste?.length) continue;
                for (const v of k.vrste) {
                    ima = true;
                    const r = blank();
                    r[0] = luka.rb;
                    r[1] = luka.naziv;
                    r[2] = k.naziv;
                    r[3] = v.naziv;
                    BROJCANI.forEach((b, i) => {
                        if (vrijediZaLuku(b, luka)) r[prvi + i] = Number(v[b.key]) || 0;
                    });
                    push(r, "cell");
                }
                const t = blank();
                t[1] = luka.naziv;
                t[2] = k.naziv;
                t[3] = "Ukupno";
                BROJCANI.forEach((b, i) => {
                    if (vrijediZaLuku(b, luka)) t[prvi + i] = k.vrste.reduce((s, v) => s + (Number(v[b.key]) || 0), 0);
                });
                push(t, "total");
            }
        }
        if (!ima) {
            const r = blank();
            r[1] = "Nema karata na ovoj plovidbi.";
            push(r, "cell");
        }

        const ws = XLSX.utils.aoa_to_sheet(rows);
        stiliziraj(ws, rows, kinds, n, prvi);
        ws["!cols"] = cols.map((c) => ({ wch: c.w }));
        ws["!merges"] = rows
            .map((_, r) => r)
            .filter((r) => kinds[r] === "title" || kinds[r] === "meta")
            .map((r) => ({ s: { r, c: 0 }, e: { r, c: n - 1 } }));
        ws["!autofilter"] = {
            ref: `${XLSX.utils.encode_cell({ r: headerRow, c: 0 })}:${XLSX.utils.encode_cell({ r: rows.length - 1, c: n - 1 })}`,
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
