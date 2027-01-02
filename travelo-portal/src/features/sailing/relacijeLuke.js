// Detalji luke: isti putnici kao na karticama kategorija, ali razloženi po
// relaciji — ukrcaj po odredištu, iskrcaj po polazištu, a oni koji ostaju na
// brodu po cijeloj relaciji. Ulaz je ticket_type_stats.relacije s poslužitelja.
//
// Svaka stavka nosi iste brojke: očekivano (kupljene karte), validirano, s
// drugih polazaka i validirano na drugom polasku. Zbroj svake kategorije mora se
// slagati s njezinom karticom:
//   ukrcaj  → sve četiri brojke kao na kartici
//   iskrcaj → validirano + s drugih = „Iskrcava se"
//   ostaje  → validirano + s drugih = „Na brodu" umanjeno za ušle u ovoj luci
const n = (v) => Number(v) || 0;
const POLJA = ["ocekivano", "validirano", "s_drugih", "drugdje"];

export const relacijeZaLuku = (relacije, luka, kategorije) => {
    const red = n(luka.order);
    const slozi = (odabrane, naziv) => kategorije
        .map((kod) => {
            const redci = odabrane
                .filter((r) => r.kategorija === kod)
                .sort((a, b) => n(a.od_red) - n(b.od_red) || n(a.do_red) - n(b.do_red))
                .map((r) => ({ naziv: naziv(r), ...Object.fromEntries(POLJA.map((p) => [p, n(r[p])])) }))
                .filter((r) => POLJA.some((p) => r[p] > 0));
            const ukupno = Object.fromEntries(POLJA.map((p) => [p, redci.reduce((z, r) => z + r[p], 0)]));
            return { kod, redci, ukupno };
        })
        .filter((k) => k.redci.length);

    return {
        ukrcaj: slozi(relacije.filter((r) => r.od === luka.harbor_id), (r) => r.do_naziv),
        iskrcaj: slozi(relacije.filter((r) => r.do === luka.harbor_id), (r) => r.od_naziv),
        ostaje: slozi(
            relacije.filter((r) => n(r.od_red) < red && n(r.do_red) > red),
            (r) => `${r.od_naziv} → ${r.do_naziv}`,
        ),
    };
};
