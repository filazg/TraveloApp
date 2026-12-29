import { useEffect, useState } from "react";
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Stack,
  Typography,
  Alert,
  TextField,
  Box,
  Divider,
  FormControlLabel,
  MenuItem,
  Switch,
} from "@mui/material";
import LockOutlinedIcon from "@mui/icons-material/LockOutlined";
import RefreshIcon from "@mui/icons-material/Refresh";
import { Autocomplete, CircularProgress, InputAdornment, IconButton, Tooltip } from "@mui/material";
import BrandMark from "./BrandMark";
import { OKOLINE, RUCNO, okolinaZa } from "./okoline";
import { allAppData, setStateData } from "../../store/appSlice";
import { useDispatch, useSelector } from "react-redux";

export default function SystemSettingsModal() {
  const dispatch = useDispatch();
  const appData = useSelector(allAppData);
  const [settingsData, setNewSettingsData] = useState(appData.basicData.settings)
  const [code, setCode] = useState('')
  const [calculated, setCalculated] = useState(false)
  const [brojevi, setBrojevi] = useState(null)

  // Trenutno stanje brojača se dohvaća tek kad se otključaju postavke — prije
  // toga forma se ni ne prikazuje.
  useEffect(() => {
    if (!calculated) return
    let otkazano = false
    ;(async () => {
      try {
        const res = await window.api.app.getNextInvoiceNumbersIPC()
        if (!otkazano && res?.ok) setBrojevi(res.data)
      } catch (e) {
        console.log('getNextInvoiceNumbersIPC nije uspio:', e?.message || e)
      }
    })()
    return () => { otkazano = true }
  }, [calculated])

  // Koliko prikaza stane na ovaj ekran — čita se pri otključavanju i nakon
  // spremanja, da se vidi što se stvarno koristi.
  const [prikaz, setPrikaz] = useState(null)
  const ucitajPrikaz = async () => {
    try { setPrikaz(await window.api.app.getDisplayScale()) } catch { setPrikaz(null) }
  }
  useEffect(() => { if (calculated) ucitajPrikaz() }, [calculated])

  // Spojeni citaci kartica. Naziv se dosad upisivao rukom, tocno onako kako ga
  // vidi sustav — jedno slovo krivo i citanje kartice tiho ne radi, bez ikakve
  // poruke. Zato se nudi popis onoga sto je stvarno spojeno.
  const [citaci, setCitaci] = useState([])
  const [citaciTraze, setCitaciTraze] = useState(false)
  const [citaciTrazeno, setCitaciTrazeno] = useState(false)

  const prepoznajCitace = async () => {
    setCitaciTraze(true)
    try {
      const res = await window.api.app.listCardReadersIPC()
      setCitaci(Array.isArray(res?.readers) ? res.readers : [])
    } catch (e) {
      console.log('listCardReadersIPC nije uspio:', e?.message || e)
      setCitaci([])
    } finally {
      setCitaciTraze(false)
      setCitaciTrazeno(true)
    }
  }

  // Popis se dohvaca kad se postavke otkljucaju — citac se u meduvremenu mogao
  // spojiti ili odspojiti, pa nema smisla pamtiti ga od dizanja aplikacije.
  useEffect(() => {
    if (!calculated) return
    prepoznajCitace()
  }, [calculated])

  const handleClose = async() => {
      setCode('')
      setCalculated(false)
      dispatch(setStateData({path:'modalsStates/showSystemSettingsModal', value:false}))
  };

  // Forma se puni kad podaci stignu, i ponovno pri svakom otvaranju.
  //
  // Modal je montiran zajedno s ekranom prijave, dakle prije nego osnovni podaci
  // stignu iz lokalne baze. Pocetna vrijednost useState-a tada je prazna i takva
  // ostaje — polja su izgledala kao da postavke nisu ni zapisane, iako u bazi
  // stoje. Ponovno punjenje pri otvaranju usput odbacuje i nespremljene izmjene
  // iz prethodnog otvaranja.
  const spremljenePostavke = appData.basicData?.settings

  // Izbor okoline: test / produkcija, ili ručni unos adrese (lokalni razvoj).
  const [rucniUnos, setRucniUnos] = useState(false)
  const okolina = rucniUnos ? RUCNO.key : (okolinaZa(settingsData?.backend_url)?.key || RUCNO.key)
  const odaberiOkolinu = (key) => {
    const o = OKOLINE.find((x) => x.key === key)
    setRucniUnos(!o)
    if (o) setNewSettingsData((prev) => ({ ...prev, backend_url: o.url }))
  }
  // Uparena blagajna nosi račune, smjene i numeraciju jednog poslužitelja, a
  // promjena adrese ih ne briše — neposlani bi računi otišli na krivi. Zato se
  // okolina bira samo dok uređaj nije uparen, isto kao na mobilnoj.
  const okolinaZakljucana = Boolean(appData.pairingData?.token) && Boolean(spremljenePostavke?.backend_url)
  useEffect(() => {
    if (!appData.modalsStates.showSystemSettingsModal) return
    // Svježa instalacija još nema zapisa — nudi se Test, isto što bi se i
    // spremilo kao zadana adresa.
    setNewSettingsData(spremljenePostavke || { backend_url: OKOLINE[0].url })
    setRucniUnos(false)
  }, [appData.modalsStates.showSystemSettingsModal, spremljenePostavke])

  const handleChange = (e) => {
        const { name, value } = e.target;

        setNewSettingsData((prev) => ({
            ...prev,
            [name]: value,
        }));
    };

  // Brojači idu u bazu kao INTEGER. Prazno polje mora ostati null (granica se
  // ne primjenjuje), a ne 0 ili "" — inače bi Math.max dobio smeće.
  const handleNumberChange = (e) => {
        const { name, value } = e.target;
        const ocisceno = String(value).replace(/\D/g, "");
        setNewSettingsData((prev) => ({
            ...prev,
            [name]: ocisceno === "" ? null : Number(ocisceno),
            // Godina se pamti automatski — granica vrijedi samo za godinu u kojoj
            // je upisana, da ne blokira godišnji reset numeracije.
            next_invoice_year: ocisceno === "" ? prev.next_invoice_year : new Date().getFullYear(),
        }));
    };


  function isoDow(date = new Date()) {
    const d = date.getDay(); // 0..6 (ned..sub)
    return d === 0 ? 7 : d;  // 1..7 (pon..ned)
  }

  function calcValueFromNow(date = new Date()) {
    const hour = date.getHours();
    const day = date.getDate();
    const month = date.getMonth() + 1;
    const dow = isoDow(date);
    const result = (hour + day + dow) * month;
    console.log({ hour, day, dow, month, result });
    return (hour + day + dow) * month;
  }

  const [pogresanKod, setPogresanKod] = useState(false)

  const handleCalculate = () => {
    const expected = calcValueFromNow();
    if (Number(code) === expected) {
      setPogresanKod(false)
      setCalculated(true);
      return
    }
    // Prije se kod tiho odbijao — polje je ostajalo puno, a nista se nije
    // dogodilo, pa je izgledalo kao da gumb ne radi.
    setPogresanKod(true)
    setCode('')
  };

  // Kod se mijenja svaki sat i zna ga samo podrska — ovo je brana, ne prijava,
  // pa zaslon govori zasto je zakljucano i sto uciniti, umjesto golog polja.
  function codeForm() {
      return(
      <>
        <DialogContent sx={{ px: 4, py: 5 }}>
          <Stack spacing={3} alignItems="center" textAlign="center">
            <Box
              sx={{
                width: 64, height: 64, borderRadius: "50%",
                display: "flex", alignItems: "center", justifyContent: "center",
                bgcolor: "primary.main", color: "primary.contrastText",
              }}
            >
              <LockOutlinedIcon sx={{ fontSize: 32 }} />
            </Box>

            <Box>
              <Typography variant="h6" fontWeight={800}>
                Postavke sustava
              </Typography>
              <Typography variant="body2" color="text.secondary" sx={{ mt: 0.5 }}>
                Zaključano — unesi pristupni kod koji ti daje podrška.
              </Typography>
            </Box>

            <TextField
              name="code"
              label="Pristupni kod"
              value={code}
              autoFocus
              onChange={(e) => { setCode(e.target.value.replace(/\D/g, "")); setPogresanKod(false) }}
              // Kod je brojcan i unosi se na blagajni, cesto na tipkovnici bez
              // numerickog dijela; Enter potvrduje da se ne mora traziti gumb.
              onKeyDown={(e) => { if (e.key === "Enter" && code) handleCalculate() }}
              error={pogresanKod}
              helperText={pogresanKod ? "Kod nije točan — zatraži novi od podrške." : " "}
              inputProps={{ inputMode: "numeric", style: { textAlign: "center", fontSize: 28, letterSpacing: 8, fontWeight: 700 } }}
              fullWidth
            />

            <Stack direction="row" spacing={1.5} sx={{ width: "100%" }}>
              <Button onClick={handleClose} variant="outlined" fullWidth sx={{ height: 52 }}>
                Odustani
              </Button>
              <Button
                onClick={handleCalculate}
                variant="contained"
                fullWidth
                disabled={!code}
                sx={{ height: 52, fontWeight: 800 }}
              >
                Otključaj
              </Button>
            </Stack>

            <BrandMark variant="caption" sx={{ opacity: 0.6 }} />
          </Stack>
        </DialogContent>
      </>
      )
    }

     const handleSubmit = async()=>{
        await window.api.app.setSystemSettingsDataIpc(settingsData);
        const basicData = await window.api.app.getLocalBasicDataIpc()

        await dispatch(setStateData({path:'basicData', value: basicData.data}));
        ucitajPrikaz()
        // Osvježi prikaz brojača — nakon spremanja početka numeracije mora se
        // vidjeti koji će broj sljedeći račun stvarno dobiti.
        try {
          const res = await window.api.app.getNextInvoiceNumbersIPC()
          if (res?.ok) setBrojevi(res.data)
        } catch (e) {
          console.log('getNextInvoiceNumbersIPC nije uspio:', e?.message || e)
        }
    }

  // Uklanjanje uparivanja: potvrda, pa glavni proces provjeri smjene i neposlano,
  // spremi kopiju i isprazni podatke. Nakon toga se ekran učita ispočetka i
  // otvori uparivanje, a poruka ga čeka u sessionStorage.
  const [uklanjanje, setUklanjanje] = useState({ otvoreno: false, radi: false, greska: "" })
  const uklanjanjeZatvori = () => setUklanjanje({ otvoreno: false, radi: false, greska: "" })
  const handleUnpair = async () => {
    setUklanjanje({ otvoreno: true, radi: true, greska: "" })
    const res = await window.api.app.unpairDevice()
    if (!res?.ok) {
      setUklanjanje({ otvoreno: true, radi: false, greska: res?.error?.message || "Uparivanje nije uklonjeno." })
      return
    }
    sessionStorage.setItem("uparivanjeUklonjeno", JSON.stringify(res.data))
    window.location.reload()
  }

  function unpairDialog() {
    return (
      <Dialog open={uklanjanje.otvoreno} onClose={uklanjanje.radi ? undefined : uklanjanjeZatvori} fullWidth maxWidth="sm">
        <DialogTitle>Ukloniti uparivanje?</DialogTitle>
        <DialogContent dividers>
          <Stack spacing={2}>
            {uklanjanje.greska ? <Alert severity="error">{uklanjanje.greska}</Alert> : null}
            <Typography>
              Blagajna (TID <strong>{appData.pairingData?.tid || "—"}</strong>) vraća se na ekran uparivanja.
              Za ponovno uparivanje treba TID i novi OTP iz portala.
            </Typography>
            <Typography variant="body2" color="text.secondary">
              Računi, karte i smjene više se neće vidjeti na ovoj blagajni; njihova kopija ostaje spremljena na
              računalu. Postavke printera, POS-a i čitača ostaju iste. Kad se isti uređaj ponovno upari na ovom
              računalu, numeracija računa nastavlja se gdje je stala.
            </Typography>
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={uklanjanjeZatvori} disabled={uklanjanje.radi} variant="outlined">Odustani</Button>
          <Button onClick={handleUnpair} disabled={uklanjanje.radi} variant="contained" color="error">
            {uklanjanje.radi ? "Uklanjam…" : "Ukloni uparivanje"}
          </Button>
        </DialogActions>
      </Dialog>
    )
  }

  function settingsForm() {
      return (
        <>
      <DialogTitle>System settings</DialogTitle>

      <DialogContent dividers>
        <Stack spacing={2}>
          <Typography variant="body2" color="text.secondary">
            Odaberi što želiš otvoriti u postavkama sustava.
          </Typography>
           <TextField
                select
                label="Okolina"
                value={okolina}
                onChange={(e) => odaberiOkolinu(e.target.value)}
                disabled={okolinaZakljucana}
                helperText={okolinaZakljucana ? "Blagajna je uparena — za promjenu okoline prvo uklonite uparivanje." : undefined}
                fullWidth
                sx={{ mb: 2 }}
                >
                {[...OKOLINE, RUCNO].map((o) => (
                    <MenuItem key={o.key} value={o.key}>
                        <Box>
                            <Typography fontWeight={600}>{o.label}</Typography>
                            <Typography variant="caption" color="text.secondary">{o.url}</Typography>
                        </Box>
                    </MenuItem>
                ))}
            </TextField>
           {okolina === RUCNO.key ? (
           <TextField
                name="backend_url"
                label="Adresa backend sustava"
                placeholder="http://localhost:5100"
                value={settingsData?.backend_url || ""}
                onChange={handleChange}
                disabled={okolinaZakljucana}
                fullWidth
                sx={{ mb: 2 }}
                />
           ) : null}
           <TextField
                select
                label="Veličina prikaza"
                value={settingsData?.display_scale || 0}
                onChange={(e) => setNewSettingsData((prev) => ({ ...prev, display_scale: Number(e.target.value) || null }))}
                helperText={prikaz ? `Trenutno ${prikaz.trenutno} %. Na ovaj zaslon stane najviše ${prikaz.stane} % — veći odabir se smanjuje na to.` : undefined}
                fullWidth
                sx={{ mb: 2 }}
                >
                <MenuItem value={0}>Automatski (prema zaslonu)</MenuItem>
                {[120, 110, 100, 90, 80, 70, 60].map((p) => (
                    <MenuItem key={p} value={p}>{p} %</MenuItem>
                ))}
            </TextField>
           <TextField
                name="printer_location"
                label="Printer za ispis računa"
                value={settingsData?.printer_location || ""}
                onChange={handleChange}
                fullWidth
                sx={{ mb: 2 }}
                />
            <TextField
                name="printer_ticket_location"
                label="Printer za ispis karata"
                value={settingsData?.printer_ticket_location || ""}
                onChange={handleChange}
                fullWidth
                sx={{ mb: 2 }}
                />
            <TextField
                name="printer_width"
                label="Širina ispisa"
                value={settingsData?.printer_width || ""}
                onChange={handleChange}
                fullWidth
                sx={{ mb: 2 }}
                />
            <Autocomplete
                freeSolo
                options={citaci}
                value={settingsData?.card_reader || ""}
                onChange={(_e, v) => setNewSettingsData((prev) => ({ ...prev, card_reader: v || "" }))}
                onInputChange={(_e, v) => setNewSettingsData((prev) => ({ ...prev, card_reader: v }))}
                sx={{ mb: 2 }}
                renderInput={(params) => (
                    <TextField
                        {...params}
                        label="Čitač kartica"
                        helperText={
                            citaciTraze
                                ? "Tražim spojene čitače…"
                                : citaci.length
                                    ? `Pronađeno čitača: ${citaci.length}`
                                    : citaciTrazeno
                                        ? "Nije pronađen nijedan čitač — provjeri je li spojen i uključen."
                                        : " "
                        }
                        InputProps={{
                            ...params.InputProps,
                            endAdornment: (
                                <>
                                    <InputAdornment position="end">
                                        <Tooltip title="Prepoznaj spojene čitače">
                                            <span>
                                                <IconButton onClick={prepoznajCitace} disabled={citaciTraze} size="small">
                                                    {citaciTraze ? <CircularProgress size={18} /> : <RefreshIcon />}
                                                </IconButton>
                                            </span>
                                        </Tooltip>
                                    </InputAdornment>
                                    {params.InputProps.endAdornment}
                                </>
                            ),
                        }}
                    />
                )}
            />
            <TextField
                name="pos_port"
                label="EFTPOS port"
                value={settingsData?.pos_port || ""}
                onChange={handleChange}
                fullWidth
                sx={{ mb: 2 }}
            />
                <Box sx={{ width: "100%", mb: 2 }}>
                <FormControlLabel
                    sx={{
                    width: "100%",
                    display: "flex",
                    justifyContent: "space-between",
                    ml: 0,
                    }}
                    control={
                    <Switch
                        checked={settingsData?.auto_validate || false}
                        onChange={(e) =>
                        setNewSettingsData((prev) => ({
                            ...prev,
                            auto_validate: e.target.checked,
                        }))
                        }
                    />
                    }
                    label={
                    <Typography>
                        Automatska validacija karata
                    </Typography>
                    }
                    labelPlacement="start"
                />
                <FormControlLabel
                    sx={{
                    width: "100%",
                    display: "flex",
                    justifyContent: "space-between",
                    ml: 0,
                    }}
                    control={
                    <Switch
                        checked={settingsData?.pos_print_on_app || false}
                        onChange={(e) =>
                        setNewSettingsData((prev) => ({
                            ...prev,
                            pos_print_on_app: e.target.checked,
                        }))
                        }
                    />
                    }
                    label={
                    <Typography>
                        Ispis platnog slipa na blagajni
                    </Typography>
                    }
                    labelPlacement="start"
                />
                <FormControlLabel
                    sx={{
                    width: "100%",
                    display: "flex",
                    justifyContent: "space-between",
                    ml: 0,
                    }}
                    control={
                    <Switch
                        checked={settingsData?.pos_print_additional_slip || false}
                        onChange={(e) =>
                        setNewSettingsData((prev) => ({
                            ...prev,
                            pos_print_additional_slip: e.target.checked,
                        }))
                        }
                    />
                    }
                    label={
                    <Typography>
                        Ispis dodatnog slipa
                    </Typography>
                    }
                    labelPlacement="start"
                />
                <FormControlLabel
                    sx={{
                    width: "100%",
                    display: "flex",
                    justifyContent: "space-between",
                    ml: 0,
                    }}
                    control={
                    <Switch
                        checked={settingsData?.printer_cut !== false}
                        onChange={(e) =>
                        setNewSettingsData((prev) => ({
                            ...prev,
                            printer_cut: e.target.checked,
                        }))
                        }
                    />
                    }
                    label={
                    <Typography>
                        Rez papira na printeru
                    </Typography>
                    }
                    labelPlacement="start"
                />
                <FormControlLabel
                    sx={{
                    width: "100%",
                    display: "flex",
                    justifyContent: "space-between",
                    ml: 0,
                    }}
                    control={
                    <Switch
                        checked={settingsData?.free_storno === true}
                        onChange={(e) =>
                        setNewSettingsData((prev) => ({
                            ...prev,
                            free_storno: e.target.checked,
                        }))
                        }
                    />
                    }
                    label={
                    <Box>
                        <Typography>
                            Slobodno storniranje
                        </Typography>
                        <Typography variant="caption" color="text.secondary">
                            {settingsData?.free_storno === true
                                ? "Storno nije vezan uz vrijeme polaska."
                                : "Storno je moguć do 30 min nakon polaska."}
                        </Typography>
                    </Box>
                    }
                    labelPlacement="start"
                />
                </Box>

            {/* Numeracija se izvodi iz najvećeg broja u lokalnoj tablici računa.
                Na novom računalu je ta tablica prazna, pa bi brojanje krenulo od
                1 i ponovilo već izdane fiskalne brojeve. Ovdje se upisuje odakle
                se nastavlja. */}
            <Divider sx={{ mb: 2 }}>
              <Typography variant="overline" color="text.secondary">Numeracija računa</Typography>
            </Divider>

            <Alert severity="info" sx={{ mb: 2 }}>
              Popunjava se samo kad se blagajna seli na drugo računalo. Upisani broj
              vrijedi kao najmanji dopušteni — ako lokalni računi već imaju veći broj,
              nastavlja se od njih. Vrijedi za tekuću godinu; iduće godine numeracija
              svejedno kreće od 1.
            </Alert>

            {brojevi ? (
              <Box sx={{ mb: 2 }}>
                <Typography variant="body2" color="text.secondary">
                  Sljedeći račun ({brojevi.year}) dobit će fiskalni broj{" "}
                  <strong>
                    {brojevi.next_invoice_fiskal_no}
                    {brojevi.business_premise_fiscal_mark
                      ? `/${brojevi.business_premise_fiscal_mark}/${brojevi.billing_device_fiscal_mark}`
                      : ""}
                  </strong>
                  , redni broj <strong>{brojevi.next_invoice_no}</strong>.
                </Typography>
                {brojevi.floor_year && Number(brojevi.floor_year) === Number(brojevi.year) ? (
                  <Typography variant="body2" color="text.secondary">
                    Postavljeni početak: fiskalni {brojevi.floor_fiskal_no ?? "—"}, redni{" "}
                    {brojevi.floor_no ?? "—"} (iz lokalnih računa bi bilo{" "}
                    {brojevi.from_local_fiskal_no} / {brojevi.from_local_no}).
                  </Typography>
                ) : null}
              </Box>
            ) : null}

            <TextField
                name="next_invoice_fiskal_no"
                label="Sljedeći fiskalni broj računa (NO iz NO/PP/NU)"
                type="number"
                value={settingsData?.next_invoice_fiskal_no ?? ""}
                onChange={handleNumberChange}
                fullWidth
                sx={{ mb: 2 }}
            />
            <TextField
                name="next_invoice_no"
                label="Sljedeći redni broj računa (interni brojač, uključuje F2)"
                type="number"
                value={settingsData?.next_invoice_no ?? ""}
                onChange={handleNumberChange}
                fullWidth
                sx={{ mb: 2 }}
            />

            <Divider sx={{ mb: 2 }} />
            <Button sx={{ height: 60, mb:2 }} fullWidth variant="contained">POŠALJI NEPOSLANE DOKUMNETE</Button>
            <Button sx={{ height: 60, mb:2 }} onClick={() => setUklanjanje({ otvoreno: true, radi: false, greska: "" })} disabled={!appData.pairingData?.token} fullWidth variant="contained">UKLONI UPARIVANJE</Button>
            <Button sx={{ height: 60 }} onClick={handleSubmit} fullWidth variant="contained">SPREMI IZMJENE</Button>   
        
        </Stack>
      </DialogContent>

      <DialogActions>
        <Button onClick={handleClose} variant="outlined">
          Zatvori
        </Button>
        
      </DialogActions>
      </>
  );
}

  return(
      <Dialog open={appData.modalsStates.showSystemSettingsModal} onClose={handleClose} fullWidth maxWidth="sm">
        {calculated ?
            settingsForm():    
            codeForm()
        }
        {unpairDialog()}
      </Dialog>
  )

  }

  
