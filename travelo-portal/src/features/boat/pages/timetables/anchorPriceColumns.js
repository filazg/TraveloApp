// Sidrena (bazna) cijena po relaciji — cijena s kojom web prodaja usporeduje
// prodajnu, uz datum. Oba polja su neobavezna: relacija bez sidrene cijene
// prodaje se kao i dosad.
//
// Stupci su isti u prozoru za novi i za postojeci plovidbeni red.

// Datum se cuva kao tekst YYYY-MM-DD (DATEONLY u bazi), a tablica za uredivanje
// datuma trazi Date — pretvara se u lokalnom vremenu, da ne skoci na dan prije.
const uDate = (v) => {
    if (!v) return null;
    if (v instanceof Date) return v;
    const m = String(v).match(/^(\d{4})-(\d{2})-(\d{2})/);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};
const uTekst = (d) => {
    if (!(d instanceof Date) || Number.isNaN(d.getTime())) return null;
    const p = (n) => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

export const sidrenaCijenaBroj = (v) => {
    if (v === null || v === undefined || v === "") return null;
    const n = Number(String(v).replace(",", "."));
    return Number.isFinite(n) && n > 0 ? Math.round(n * 100) / 100 : null;
};

export const anchorPriceColumns = [
    {
        field: "anchor_price",
        type: "number",
        headerName: "Sidrena cijena",
        flex: 2,
        editable: true,
        valueSetter: (value, row) => ({ ...row, anchor_price: sidrenaCijenaBroj(value) }),
        valueFormatter: (value) => (value === null || value === undefined || value === "" ? "" : Number(value).toFixed(2)),
    },
    {
        field: "anchor_price_date",
        type: "date",
        headerName: "Datum sidrene cijene",
        flex: 2,
        editable: true,
        valueGetter: (value) => uDate(value),
        valueSetter: (value, row) => ({ ...row, anchor_price_date: uTekst(value) }),
        valueFormatter: (value) => (value ? value.toLocaleDateString("hr-HR") : ""),
    },
];
