import { Box, Card, CardActionArea, Chip, Stack, Typography } from "@mui/material";
import ContentCopyIcon from "@mui/icons-material/ContentCopy";
import CreditCardOffIcon from "@mui/icons-material/CreditCardOff";
import CloudOffIcon from "@mui/icons-material/CloudOff";
import RemoveShoppingCartIcon from "@mui/icons-material/RemoveShoppingCart";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLong";
import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { useDispatch } from "react-redux";
import { setAuthData } from "../auth/authSlice";
import ModulZaglavlje from "../modules/ModulZaglavlje";

// Boja modula — ista koja stoji u katalogu za KONTROLA.
const ACCENT = "#B3261E";

function TileCard({ icon: Icon, title, subtitle, enabled, onClick }) {
    return (
        <Card
            variant="outlined"
            sx={{
                width: 300,
                minHeight: 96,
                borderRadius: 2,
                borderColor: "rgba(15,23,42,0.08)",
                transition: "all .15s ease",
                position: "relative",
                overflow: "hidden",
                opacity: enabled ? 1 : 0.55,
                "&:hover": enabled ? {
                    transform: "translateY(-2px)",
                    boxShadow: "0 8px 24px rgba(15,23,42,0.08)",
                    borderColor: ACCENT,
                } : {},
                "&::before": {
                    content: '""',
                    position: "absolute",
                    left: 0, top: 0, bottom: 0,
                    width: 6,
                    background: ACCENT,
                },
            }}
        >
            <CardActionArea disabled={!enabled} onClick={onClick} sx={{ height: "100%", pl: 1.5 }}>
                <Stack direction="row" alignItems="center" spacing={2} sx={{ px: 2, py: 1.5 }}>
                    <Box
                        sx={{
                            width: 48, height: 48,
                            borderRadius: 1.5,
                            bgcolor: "rgba(179,38,30,0.12)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                        }}
                    >
                        <Icon sx={{ color: ACCENT, fontSize: 28 }} />
                    </Box>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Stack direction="row" alignItems="center" spacing={1}>
                            <Typography fontWeight={700} fontSize={15} noWrap sx={{ textTransform: "uppercase" }}>
                                {title}
                            </Typography>
                            {!enabled && (
                                <Chip label="uskoro" size="small" sx={{ height: 18, fontSize: 10, fontWeight: 700 }} />
                            )}
                        </Stack>
                        {subtitle && (
                            <Typography variant="caption" color="text.secondary" noWrap>
                                {subtitle}
                            </Typography>
                        )}
                    </Box>
                </Stack>
            </CardActionArea>
        </Card>
    );
}

const CARDS = [
    {
        label: "Kontrola kopija karata",
        subtitle: "Sukobi original/kopija i ispisane kopije",
        icon: ContentCopyIcon,
        path: "/kontrola/kopije_karata",
        enabled: true,
    },
    {
        label: "Greške s povlaštenim karticama",
        subtitle: "Otočne izdane bez provjere iskaznice",
        icon: CreditCardOffIcon,
        path: "/kontrola/greske_povlastenih",
        enabled: true,
    },
    {
        label: "Offline prodaja",
        subtitle: "Povlaštene karte prodane bez veze sa SEOP-om",
        icon: CloudOffIcon,
        path: "/kontrola/offline_prodaja",
        enabled: true,
    },
    {
        label: "Storniranje",
        subtitle: "Storna karata po vremenu od polaska i validirane",
        icon: RemoveShoppingCartIcon,
        path: "/kontrola/storniranje",
        enabled: true,
    },
    {
        label: "F2 greške",
        subtitle: "Računi koje YesCor nije primio ili fiskalizirao",
        icon: ReceiptLongIcon,
        path: "/kontrola/f2_greske",
        enabled: true,
    },
];

export default function KontrolaPage() {
    const navigate = useNavigate();
    const dispatch = useDispatch();

    useEffect(() => {
        dispatch(setAuthData({ path: "loading", value: false }));
    }, [dispatch]);

    const handleClick = (c) => () => {
        if (!c.enabled) return;
        dispatch(setAuthData({ path: "loadingMessage", value: "Povezivanje na poslužitelj" }));
        dispatch(setAuthData({ path: "loading", value: true }));
        navigate(c.path);
    };

    return (
        <Box sx={{ width: "100%", maxWidth: 1400 }}>
            <ModulZaglavlje modulKey="KONTROLA" />
            <Box
                sx={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))",
                    gap: 2,
                }}
            >
                {CARDS.map((c) => (
                    <TileCard
                        key={c.label}
                        icon={c.icon}
                        title={c.label}
                        subtitle={c.subtitle}
                        enabled={c.enabled}
                        onClick={handleClick(c)}
                    />
                ))}
            </Box>
        </Box>
    );
}
