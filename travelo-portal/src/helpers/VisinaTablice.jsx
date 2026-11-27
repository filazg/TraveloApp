import { useLayoutEffect, useRef, useState } from "react";
import Box from "@mui/material/Box";

// Okvir tablice koji se rasteže do dna prozora.
//
// Fiksna visina (npr. 80vh) na nižem ekranu gura ono što je ispod tablice
// (gumb "Dodaj ...") ispod ruba prozora. Ovdje se visina računa iz stvarnog
// rasporeda: prozor minus sve iznad tablice minus sve ispod nje do kraja
// stranice. Tablica tako uzme točno ostatak, a gumb ispod ostaje vidljiv.
//
// "Ispod" se mjeri do kraja sadržaja stranice ([data-fill-root] u AppLayoutu)
// plus donji razmak okvira, jer sam okvir stranice ide barem do dna prozora.
// Na vrlo niskom ekranu tablica ne ide ispod MIN_VISINA; tada se stranica
// skrola kao i prije.
const MIN_VISINA = 300;

const razmakDolje = (el) => (el ? parseFloat(getComputedStyle(el).paddingBottom) || 0 : 0);

export default function VisinaTablice({ sx, children, min = MIN_VISINA }) {
    const ref = useRef(null);
    const [visina, setVisina] = useState(null);

    useLayoutEffect(() => {
        const okvir = ref.current;
        if (!okvir) return undefined;
        const korijen = okvir.closest("[data-fill-root]");

        const izmjeri = () => {
            const r = okvir.getBoundingClientRect();
            const ispod = korijen
                ? korijen.getBoundingClientRect().bottom - r.bottom + razmakDolje(korijen.parentElement)
                : 0;
            const vrh = r.top + window.scrollY;
            const nova = Math.max(min, Math.floor(document.documentElement.clientHeight - vrh - ispod));
            setVisina((stara) => (stara !== null && Math.abs(stara - nova) < 2 ? stara : nova));
        };

        izmjeri();
        window.addEventListener("resize", izmjeri);
        // Promjena sadržaja iznad ili ispod (filteri u dva reda, poruka o
        // grešci...) mijenja i raspoloživu visinu. Promjena same tablice
        // vraća istu vrijednost, pa nema petlje.
        const ro = typeof ResizeObserver !== "undefined" ? new ResizeObserver(izmjeri) : null;
        if (ro && korijen) ro.observe(korijen);
        return () => {
            window.removeEventListener("resize", izmjeri);
            if (ro) ro.disconnect();
        };
    }, [min]);

    return (
        <Box ref={ref} sx={{ ...sx, height: visina ?? "70vh" }}>
            {children}
        </Box>
    );
}
