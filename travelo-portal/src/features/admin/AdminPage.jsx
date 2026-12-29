import { Alert, Box, Card, CardActionArea, Stack, Typography } from "@mui/material";
import DevicesIcon from "@mui/icons-material/Devices";
import LoginIcon from "@mui/icons-material/Login";
import DevicesOtherIcon from "@mui/icons-material/DevicesOther";
import CreditCardIcon from "@mui/icons-material/CreditCard";
import HandshakeIcon from "@mui/icons-material/Handshake";
import SpeedIcon from "@mui/icons-material/Speed";
import VpnKeyIcon from "@mui/icons-material/VpnKey";
import PaymentsIcon from "@mui/icons-material/Payments";
import QrCode2Icon from "@mui/icons-material/QrCode2";
import SyncIcon from "@mui/icons-material/Sync";
import SwapHorizIcon from "@mui/icons-material/SwapHoriz";
import SystemUpdateIcon from "@mui/icons-material/SystemUpdate";
import { useNavigate } from "react-router-dom";
import { useSelector } from "react-redux";
import { authSliceData } from "../auth/authSlice";
import ModulZaglavlje from "../modules/ModulZaglavlje";

// Modul "Administracija" — NE dodjeljuje se korisnicima (nije u katalogu ni u
// popisu prava), vidi ga samo korisnik nfilipec. Ista provjera stoji na tile-u
// na naslovnici i ovdje.
const ADMIN_USER = "nfilipec";
const ACCENT = "#0D9488";

function TileCard({ icon: Icon, title, subtitle, onClick }) {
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
                "&:hover": {
                    transform: "translateY(-2px)",
                    boxShadow: "0 8px 24px rgba(15,23,42,0.08)",
                    borderColor: ACCENT,
                },
                "&::before": {
                    content: '""',
                    position: "absolute",
                    left: 0, top: 0, bottom: 0,
                    width: 6,
                    background: ACCENT,
                },
            }}
        >
            <CardActionArea onClick={onClick} sx={{ height: "100%", pl: 1.5 }}>
                <Stack direction="row" alignItems="center" spacing={2} sx={{ px: 2, py: 1.5 }}>
                    <Box
                        sx={{
                            width: 48, height: 48,
                            borderRadius: 1.5,
                            bgcolor: "rgba(13,148,136,0.10)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                        }}
                    >
                        <Icon sx={{ color: ACCENT, fontSize: 28 }} />
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                        <Typography fontWeight={700} fontSize={15} noWrap sx={{ textTransform: "uppercase" }}>{title}</Typography>
                        {subtitle && (
                            <Typography variant="caption" color="text.secondary" noWrap>{subtitle}</Typography>
                        )}
                    </Box>
                </Stack>
            </CardActionArea>
        </Card>
    );
}

export default function AdminPage() {
    const navigate = useNavigate();
    const authData = useSelector(authSliceData);

    if (authData?.loggedUserData?.username !== ADMIN_USER) {
        return (
            <Box sx={{ p: 2 }}>
                <Alert severity="error">Pristup je ograničen.</Alert>
            </Box>
        );
    }

    const tiles = [
        {
            title: "Desktop verzije",
            subtitle: "Objava i pregled verzija desktop aplikacije",
            icon: DevicesIcon,
            path: "/desk_updater",
        },
        {
            title: "Verzije aplikacija",
            subtitle: "Aktualna verzija desk/mobile i hitnost nadogradnje (obavijest … kritično)",
            icon: SystemUpdateIcon,
            path: "/admin/app_versions",
        },
        {
            title: "Prijave na sustav",
            subtitle: "Log prijava portal korisnika (uspjeh/neuspjeh)",
            icon: LoginIcon,
            path: "/admin/login_logs",
        },
        {
            title: "Uređaji i verzije",
            subtitle: "Stanje po uređaju — SN, zadnje spajanje i ažuriranje verzije",
            icon: DevicesOtherIcon,
            path: "/admin/devices",
        },
        {
            title: "AKD log",
            subtitle: "Pozivi prema SEOP-u i MOSI-ju s odgovorima",
            icon: CreditCardIcon,
            path: "/admin/akd_logs",
        },
        {
            title: "API partneri",
            subtitle: "Log spajanja partnera preko API-ja",
            icon: HandshakeIcon,
            path: "/admin/api_logs",
        },
        {
            title: "Web Page API",
            subtitle: "Ključevi za javnu web stranicu (x-api-key)",
            icon: VpnKeyIcon,
            path: "/admin/web_page_api",
        },
        {
            title: "Prekoračenja limita",
            subtitle: "Adrese koje su prešle dopušteno pozivanje API-ja",
            icon: SpeedIcon,
            path: "/admin/api_limits",
        },
        {
            title: "Komunikacija uređaja",
            subtitle: "Log poziva deska i mobilne prema poslužitelju",
            icon: SyncIcon,
            path: "/admin/terminal_logs",
        },
        {
            title: "SEOP servis",
            subtitle: "Novi (REST) ili stari (SOAP) AKD SEOP",
            icon: SwapHorizIcon,
            path: "/admin/seop_protokol",
        },
        {
            title: "Tipovi plaćanja",
            subtitle: "Vrste od kojih se slažu sredstva plaćanja",
            icon: PaymentsIcon,
            path: "/admin/payment_types",
        },
        {
            title: "Serijski brojevi",
            subtitle: "SN-ovi uređaja koji se biraju na naplatnom uređaju",
            icon: QrCode2Icon,
            path: "/admin/device_serial_numbers",
        },
    ];

    return (
        <Box sx={{ width: "100%", maxWidth: 1400 }}>
            <ModulZaglavlje naslov="Sistem" podnaslov="Sustavske radnje dostupne administratoru" boja="#232526" />
            <Box sx={{ mb: 3 }} />
            <Box
                sx={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))",
                    gap: 2,
                }}
            >
                {tiles.map((tile, i) => (
                    <TileCard key={i} icon={tile.icon} title={tile.title} subtitle={tile.subtitle} onClick={() => navigate(tile.path)} />
                ))}
            </Box>
        </Box>
    );
}
