import { Box, Button, Modal, Typography } from "@mui/material";
import { useCallback, useRef, useState } from "react";
import { useSelector } from "react-redux";
import { allAppData } from "../../store/appSlice";

const modalStyle = {
    position: "absolute",
    top: "50%",
    left: "50%",
    transform: "translate(-50%, -50%)",
    width: "50%",
    maxHeight: "90vh",
    overflowY: "auto",
    bgcolor: "background.paper",
    border: "2px solid #000",
    boxShadow: 24,
    p: 4,
};

const uuidOf = (p) => p?.uuid || p?.payment_method_uuid;
const nameOf = (p) => p?.payment_method_name || p?.name || "";
// Storno je novi račun i mora pripasti otvorenoj smjeni operatera. Provjerava se
// prije svega ostalog — inače bi kartični povrat na terminalu prošao, a storno
// račun bi se tek onda odbio (novac vraćen, storna nema).
export const otvorenaSmjena = (appData) => (appData?.shiftsData?.shifts || []).find(
    (s) => s.operater_username === appData?.logedUser?.user_username && s.shift_open === true
);
export const PORUKA_BEZ_SMJENE = 'Nemate otvorenu smjenu — otvorite smjenu pa ponovite storno.';

export const jeKartica = (p) => (p?.payment_type_acr || p?.acr) === "K" || p?.is_card_payment === true;

// Odabir sredstva povrata pri storniranju (račun i pojedina karta).
//
// Pravilo: na karticu se vraća samo ono što je karticom i plaćeno — povrat ide
// kroz POS terminal na istu transakciju, pa bez kartičnog plaćanja nema na što.
// Gotovinski (i svaki drugi nekartični) račun vraća se samo nekartičnim
// sredstvom. Kartični račun može se vratiti karticom ili, ako kupac želi ili
// kartični povrat nije moguć, bilo kojim drugim sredstvom.
//
// ask() vraća { status:false } kad blagajnik odustane, inače
// { status:true, method } s odabranim sredstvom iz šifarnika.
export function useRefundMethodPicker() {
    const appData = useSelector(allAppData);
    const [open, setOpen] = useState(false);
    const [ctx, setCtx] = useState({ label: "", amount: 0, kartica: false, razlogBezKartice: "", izvorniUuid: null });
    const resolverRef = useRef(null);

    const sredstva = (appData.basicData?.payment_methods || []).filter((p) => p && p.is_active !== false);

    /**
     * @param {object} o
     * @param {string} o.label          npr. "Račun 12/PP/1"
     * @param {number} o.amount         iznos povrata (već s postotkom)
     * @param {boolean} o.karticaDopustena  smije li se vratiti na karticu
     * @param {string} [o.razlogBezKartice] objašnjenje kad kartica nije dopuštena
     * @param {string} [o.izvorniUuid]  sredstvo kojim je račun plaćen (označi se)
     */
    const ask = useCallback(({ label, amount, karticaDopustena, razlogBezKartice, izvorniUuid } = {}) => {
        setCtx({
            label: label || "",
            amount: Number(amount) || 0,
            kartica: !!karticaDopustena,
            razlogBezKartice: razlogBezKartice || "",
            izvorniUuid: izvorniUuid || null,
        });
        setOpen(true);
        return new Promise((resolve) => { resolverRef.current = resolve; });
    }, []);

    const answer = (method) => {
        setOpen(false);
        if (resolverRef.current) {
            resolverRef.current(method ? { status: true, method } : { status: false });
            resolverRef.current = null;
        }
    };

    const imaKarticnih = sredstva.some(jeKartica);

    const dialog = (
        <Modal open={open} onClose={() => answer(null)} sx={{ zIndex: (theme) => theme.zIndex.modal + 10 }}>
            <Box sx={modalStyle}>
                <Typography variant="h6" component="h2" align="center" sx={{ mb: 1 }}>
                    Sredstvo povrata
                </Typography>
                <Typography variant="body2" align="center" sx={{ mb: 3 }}>
                    {ctx.label}
                    {ctx.amount ? ` · povrat ${ctx.amount.toFixed(2)} EUR` : ""}
                </Typography>

                <Box sx={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 2 }}>
                    {sredstva.map((p) => {
                        const kartica = jeKartica(p);
                        const zabranjeno = kartica && !ctx.kartica;
                        const izvorno = uuidOf(p) === ctx.izvorniUuid;
                        return (
                            <Button
                                key={uuidOf(p)}
                                variant={izvorno ? "contained" : "outlined"}
                                disabled={zabranjeno}
                                sx={{ height: 110, display: "flex", flexDirection: "column", lineHeight: 1.2 }}
                                onClick={() => answer(p)}
                            >
                                <Typography variant="h6" component="span" fontWeight="bold">{nameOf(p)}</Typography>
                                {izvorno ? (
                                    <Typography variant="caption" component="span" sx={{ mt: 0.5 }}>
                                        kako je plaćeno
                                    </Typography>
                                ) : null}
                                {zabranjeno ? (
                                    <Typography variant="caption" component="span" sx={{ mt: 0.5 }}>
                                        nije moguće
                                    </Typography>
                                ) : null}
                            </Button>
                        );
                    })}
                </Box>

                {imaKarticnih && !ctx.kartica && ctx.razlogBezKartice ? (
                    <Typography variant="body2" color="text.secondary" align="center" sx={{ mt: 2 }}>
                        {ctx.razlogBezKartice}
                    </Typography>
                ) : null}

                <Button fullWidth variant="outlined" sx={{ mt: 3, height: 56 }} onClick={() => answer(null)}>
                    Odustani
                </Button>
            </Box>
        </Modal>
    );

    return { ask, dialog };
}
