import { Box, Checkbox, FormControlLabel, TextField } from "@mui/material";
import { useDispatch, useSelector } from "react-redux";
import { authSliceData } from "../../../auth/authSlice";
import { postBoatThunk } from "../../boatSlice";

// Prečac "Objavi i na webu" iz operativnih modula (Dispečer: otkaz i pomak
// polaska; Kapetan: otkaz uplovljavanja). Obavijest ide u istu tablicu kao
// Plovidba -> Obavijesti i odande na web stranicu.

// Vrijeme kako ga baza drzi ("DD.MM.YYYY. HH:mm") — za tekst obavijesti i za
// kraj njezina prikaza. new Date() taj zapis ne razumije, pa rucno.
const RE_VRIJEME = /^(\d{2})\.(\d{2})\.(\d{4})\.?\s*(\d{2}):(\d{2})/;
export const polazakTekst = (v) => {
    const m = RE_VRIJEME.exec(String(v || ""));
    return m ? `${m[1]}.${m[2]}.${m[3]}. u ${m[4]}:${m[5]}` : String(v || "");
};
export const polazakTrenutak = (v) => {
    const m = RE_VRIJEME.exec(String(v || ""));
    return m ? new Date(+m[3], +m[2] - 1, +m[1], +m[4], +m[5]).toISOString() : null;
};

// Kvačica s naslovom i tekstom. Naslov i tekst su predlozeni iz podataka;
// dok ih korisnik ne promijeni (null), prate izmjene prijedloga.
export function WebObjava({ ukljuceno, setUkljuceno, naslov, setNaslov, tekst, setTekst, zadaniNaslov, zadaniTekst }) {
    return (
        <Box sx={{ mt: 2 }}>
            <FormControlLabel
                control={<Checkbox checked={ukljuceno} onChange={(e) => setUkljuceno(e.target.checked)} />}
                label="Objavi i na webu (obavijest na web stranici)"
            />
            {ukljuceno && (
                <>
                    <TextField
                        fullWidth
                        label="Naslov obavijesti na webu"
                        value={naslov ?? zadaniNaslov}
                        onChange={(e) => setNaslov(e.target.value)}
                        sx={{ mt: 1, mb: 2 }}
                    />
                    <TextField
                        fullWidth
                        multiline
                        minRows={3}
                        label="Tekst obavijesti na webu"
                        value={tekst ?? zadaniTekst}
                        onChange={(e) => setTekst(e.target.value)}
                    />
                </>
            )}
        </Box>
    );
}

// Objava kao "Hitno" s izvorom modula. Neuspjeh objave javlja se zasebno i
// ne smije sakriti da je sama radnja (otkaz, pomak) provedena.
export function useObjavaNaWebu(source, uvod) {
    const dispatch = useDispatch();
    const authData = useSelector(authSliceData);
    return async (title, text, valid_to) => {
        const odg = await dispatch(postBoatThunk({
            path: "web_notices",
            data: {
                title, text, severity: "urgent", valid_from: null, valid_to,
                source, updated_by_username: authData?.loggedUserData?.username || null,
            },
        }));
        if (odg?.meta?.requestStatus !== "fulfilled") {
            window.alert(`${uvod}, ali obavijest na webu nije objavljena: ` + (odg?.error?.message || "greška"));
        }
    };
}
