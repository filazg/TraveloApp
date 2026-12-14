import { Backdrop, Box, Button, CircularProgress, Typography } from "@mui/material";
import { useEffect, useState } from "react";
import { useSelector } from "react-redux";
import { allAppData } from "../../store/appSlice";

export default function LoadingScreen() {
  const appData = useSelector(allAppData);
  // Glavni proces javlja dok OTP POS obrađuje transakciju; tada se nudi prekid.
  const [posBusy, setPosBusy] = useState(false);
  const [prekid, setPrekid] = useState({ salje: false, poruka: "" });
  const [posInfo, setPosInfo] = useState("");

  useEffect(() => {
    if (!window?.api?.app?.onPosBusy) return undefined;
    return window.api.app.onPosBusy((busy, info) => {
      setPosBusy(!!busy);
      setPosInfo(busy ? info || "" : "");
      if (!busy) setPrekid({ salje: false, poruka: "" });
    });
  }, []);

  const odustani = async () => {
    setPrekid({ salje: true, poruka: "" });
    const res = await window.api.app.cancelCardPaymentIPC();
    const r = res?.data || {};
    let poruka = "";
    if (!res?.ok) poruka = res?.error?.details || res?.error?.message || "Prekid nije uspio.";
    else if (r.accepted) poruka = "Prekid poslan terminalu, čekam potvrdu…";
    else poruka = `${r.message || "Terminal nije prihvatio prekid."} Prekinite transakciju na terminalu.`;
    setPrekid({ salje: false, poruka });
  };

  return (
    <Backdrop open={appData.status !=='ready'}
        sx={{
        color: "#fff",
        // Iznad SVIH prozora, ne samo osnovnog modala: storno, pregled računa,
        // popis karata i zaključak smjene stoje na modal+10, pa se prekrivač s
        // modal+1 crtao ispod njih — radnja bi trajala, a ekran izgledao mrtav.
        zIndex: (theme) => theme.zIndex.modal + 500,
    }}
    >
      <Box sx={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 2 }}>
        <Box sx={{ display: "flex", alignItems: "center", gap: 2 }}>
          <Typography>{appData.loadingText}</Typography>
          <CircularProgress sx={{
              color: 'inherit',
          }} />
        </Box>
        {posBusy && (
          <>
            {posInfo && <Typography variant="body2" sx={{ color: "warning.light" }}>{posInfo}</Typography>}
            <Button variant="contained" color="error" onClick={odustani} disabled={prekid.salje}>
              {prekid.salje ? "Prekidam…" : "Odustani"}
            </Button>
            {prekid.poruka && <Typography variant="body2">{prekid.poruka}</Typography>}
          </>
        )}
      </Box>
    </Backdrop>
  );
}
