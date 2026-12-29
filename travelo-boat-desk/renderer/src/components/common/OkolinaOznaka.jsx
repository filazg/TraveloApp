import { Box, GlobalStyles } from "@mui/material";
import { useSelector } from "react-redux";
import { allAppData } from "../../store/appSlice";
import { okolinaZa } from "./okoline";

const VISINA = "24px";

// Žuta traka na vrhu svakog ekrana kad blagajna NIJE na produkciji — da se na
// testnoj ne prodaje kao da je prava (isto kao na mobilnoj). Testna je svaka
// okolina koja nije produkcija, i ručno upisan poslužitelj. Produkcija nema
// oznaku.
//
// Visinu trake ekrani čitaju iz --traka-okoline (bez trake 0), jer su visoki
// točno koliko i prozor.
export default function OkolinaOznaka() {
  const postavke = useSelector(allAppData).basicData?.settings;
  // undefined = lokalna baza još nije pročitana; tada se ne zna gdje smo, pa
  // produkcijska blagajna pri pokretanju ne smije bljesnuti kao testna.
  if (postavke === undefined) return null;
  if (okolinaZa(postavke?.backend_url)?.key === "prod") return null;

  return (
    <>
      <GlobalStyles styles={{ ":root": { "--traka-okoline": VISINA } }} />
      <Box
        sx={{
          height: VISINA,
          lineHeight: VISINA,
          textAlign: "center",
          fontSize: 13,
          fontWeight: 800,
          bgcolor: "#FACC15",
          color: "#383E42",
        }}
      >
        Testno okruženje
      </Box>
    </>
  );
}
