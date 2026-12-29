import { useEffect, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { Alert, Box, Button, Dialog, DialogActions, DialogContent, DialogTitle, Typography } from "@mui/material";
import { selectStage } from "../../store/appSlice";

// Traka o novoj verziji prema pravilu s poslužitelja (portal: Sistem → Verzije
// aplikacija). Razine:
//   obavijest   — traka, operater je može zatvoriti
//   preporuceno — traka ostaje do nadogradnje
//   vazno       — traka + upozorenje pri svakoj prijavi (rok → kritično)
//   kriticno    — traka + nova prodaja zabranjena (provjera u BottomBar i u
//                 glavnom procesu); storno i zatvaranje smjene rade
// Instalaciju i dalje radi automatsko ažuriranje (updateService) — čim je
// verzija preuzeta i operater se odjavi.
const BOJA = { obavijest: "info", preporuceno: "info", vazno: "warning", kriticno: "error" };

const formatRok = (v) => {
  const d = v ? new Date(v) : null;
  return d && !Number.isNaN(d.getTime()) ? d.toLocaleString("hr-HR") : null;
};

export default function UpdatePolicyBanner() {
  const stage = useSelector(selectStage);
  const [pravilo, setPravilo] = useState(null);
  const [zatvoreno, setZatvoreno] = useState(null); // verzija koju je operater zatvorio
  const [upozorenje, setUpozorenje] = useState(false);
  const [trazeno, setTrazeno] = useState(false);
  const zadnjiStage = useRef(stage);

  useEffect(() => {
    window?.api?.app?.getUpdatePolicy?.().then((p) => setPravilo(p || null)).catch(() => {});
    const off = window?.api?.app?.onUpdatePolicy?.((p) => setPravilo(p || null));
    // Rok za 'važno' može isteći dok app radi — glavni proces to računa pri čitanju.
    const t = setInterval(() => {
      window?.api?.app?.getUpdatePolicy?.().then((p) => setPravilo(p || null)).catch(() => {});
    }, 60 * 1000);
    return () => { if (typeof off === "function") off(); clearInterval(t); };
  }, []);

  // 'Važno': upozorenje pri svakom ulasku u prodaju (prijavi).
  useEffect(() => {
    if (stage === "sales" && zadnjiStage.current !== "sales" && pravilo?.level === "vazno") setUpozorenje(true);
    zadnjiStage.current = stage;
  }, [stage, pravilo]);

  if (!pravilo || stage === "pairing") return null;
  const { level, latest_version, message, rok } = pravilo;
  if (level === "obavijest" && zatvoreno === latest_version) return null;

  const preuzmi = () => {
    setTrazeno(true);
    window?.api?.app?.checkUpdateNow?.();
  };

  let naslov = `Dostupna je nova verzija ${latest_version}`;
  if (level === "vazno") naslov = `Važna nadogradnja na verziju ${latest_version}${formatRok(rok) ? ` — najkasnije do ${formatRok(rok)}` : ""}`;
  if (level === "kriticno") naslov = `Prodaja je zaustavljena — potrebna je nadogradnja na verziju ${latest_version}`;

  return (
    <>
      <Box sx={{ position: "fixed", top: "calc(8px + var(--traka-okoline, 0px))", left: "50%", transform: "translateX(-50%)", zIndex: (t) => t.zIndex.modal + 500, width: { xs: "94vw", md: 760 } }}>
        <Alert
          severity={BOJA[level] || "info"}
          variant={level === "kriticno" ? "filled" : "standard"}
          sx={{ boxShadow: 4, alignItems: "center" }}
          onClose={level === "obavijest" ? () => setZatvoreno(latest_version) : undefined}
          action={
            <Button color="inherit" size="small" onClick={preuzmi} disabled={trazeno} sx={{ whiteSpace: "nowrap" }}>
              {trazeno ? "Preuzima se…" : "Preuzmi"}
            </Button>
          }
        >
          <Typography sx={{ fontWeight: 700, fontSize: 14 }}>{naslov}</Typography>
          {message ? <Typography sx={{ fontSize: 13 }}>{message}</Typography> : null}
          <Typography sx={{ fontSize: 12, opacity: 0.85 }}>
            Trenutna verzija {pravilo.current_version}. Nova verzija se instalira sama kad je preuzeta i operater se odjavi.
          </Typography>
        </Alert>
      </Box>

      <Dialog open={upozorenje} onClose={() => setUpozorenje(false)}>
        <DialogTitle>Važna nadogradnja</DialogTitle>
        <DialogContent>
          <Typography sx={{ mb: 1 }}>
            Potrebna je nadogradnja na verziju <b>{latest_version}</b>
            {formatRok(rok) ? <> najkasnije do <b>{formatRok(rok)}</b>. Nakon toga prodaja neće biti moguća dok se blagajna ne nadogradi.</> : "."}
          </Typography>
          {message ? <Typography color="text.secondary">{message}</Typography> : null}
        </DialogContent>
        <DialogActions>
          <Button onClick={() => { preuzmi(); setUpozorenje(false); }}>Preuzmi sada</Button>
          <Button variant="contained" onClick={() => setUpozorenje(false)}>U redu</Button>
        </DialogActions>
      </Dialog>
    </>
  );
}
