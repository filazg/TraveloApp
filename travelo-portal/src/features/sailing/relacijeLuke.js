// Detalji luke: isti putnici kao na karticama kategorija, ali razloženi po
// relaciji — ukrcaj po odredištu, iskrcaj po polazištu, a oni koji ostaju na
// brodu po cijeloj relaciji. Ulaz je ticket_type_stats.relacije s poslužitelja.
//
// Zbroj svake kategorije mora biti isti kao na njezinoj kartici:
//   ukrcaj  → Očekivano / Validirano / S drugih polazaka / Validirano na drugom polasku
//   iskrcaj → Iskrcava se
//   ostaje  → Na brodu umanjeno za one koji su ušli u ovoj luci
const n = (v) => Number(v) || 0;

export const relacijeZaLuku = (relacije, luka, kategorije) => {
    const red = n(luka.order);
    const naBrodu = (r) => n(r.validirano) + n(r.s_drugih);
    const slozi = (odabrane, redak, polja) => kategorije
        .map((kod) => {
            const redci = odabrane
                .filter((r) => r.kategorija === kod)
                .sort((a, b) => n(a.od_red) - n(b.od_red) || n(a.do_red) - n(b.do_red))
                .map(redak)
                .filter((r) => polja.some((p) => r[p] > 0));
            const ukupno = Object.fromEntries(polja.map((p) => [p, redci.reduce((z, r) => z + r[p], 0)]));
            return { kod, redci, ukupno };
        })
        .filter((k) => k.redci.length);

    return {
        ukrcaj: slozi(
            relacije.filter((r) => r.od === luka.harbor_id),
            (r) => ({
                naziv: r.do_naziv,
                ocekivano: n(r.ocekivano), validirano: n(r.validirano), s_drugih: n(r.s_drugih), drugdje: n(r.drugdje),
            }),
            ["ocekivano", "validirano", "s_drugih", "drugdje"],
        ),
        iskrcaj: slozi(
            relacije.filter((r) => r.do === luka.harbor_id),
            (r) => ({ naziv: r.od_naziv, broj: naBrodu(r) }),
            ["broj"],
        ),
        ostaje: slozi(
            relacije.filter((r) => n(r.od_red) < red && n(r.do_red) > red),
            (r) => ({ naziv: `${r.od_naziv} → ${r.do_naziv}`, broj: naBrodu(r) }),
            ["broj"],
        ),
    };
};
