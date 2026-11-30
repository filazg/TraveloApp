import { Box, Card, CardActionArea, Stack, Typography } from "@mui/material";
import { useT } from "../../i18n/useT";
import RouteIcon from '@mui/icons-material/Route';
import PendingActionsIcon from '@mui/icons-material/PendingActions';
import DirectionsBoatIcon from '@mui/icons-material/DirectionsBoat';
import RecentActorsIcon from '@mui/icons-material/RecentActors';
import SailingIcon from '@mui/icons-material/Sailing';
import AnchorIcon from '@mui/icons-material/Anchor';
import CampaignIcon from '@mui/icons-material/Campaign';
import AssignmentIcon from '@mui/icons-material/Assignment';
import VerifiedUserIcon from "@mui/icons-material/VerifiedUser";
import { useNavigate } from "react-router-dom";
import { useDispatch } from "react-redux";
import { setAuthData } from "../auth/authSlice";
import ModulZaglavlje from "../modules/ModulZaglavlje";

const ACCENT = "#175BD0";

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
                            bgcolor: "rgba(23,91,208,0.08)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            flexShrink: 0,
                        }}
                    >
                        <Icon sx={{ color: ACCENT, fontSize: 28 }} />
                    </Box>
                    <Box sx={{ minWidth: 0 }}>
                        <Typography fontWeight={700} fontSize={15} noWrap sx={{ textTransform: "uppercase" }}>
                            {title}
                        </Typography>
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

// Sekcija = naslov + mreža pločica (kao modul Autobus u bus portalu). Sekcije
// prate grupe padajućeg izbornika modula.
function Section({ title, subtitle, children }) {
    return (
        <Box>
            <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 1.5 }}>
                <Box sx={{ width: 4, height: 22, borderRadius: 1, background: ACCENT }} />
                <Box>
                    <Typography sx={{ fontWeight: 800, fontSize: 13, letterSpacing: 1.2, textTransform: "uppercase", color: "text.primary" }}>
                        {title}
                    </Typography>
                    {subtitle && (
                        <Typography variant="caption" color="text.secondary">{subtitle}</Typography>
                    )}
                </Box>
            </Stack>
            <Box
                sx={{
                    display: "grid",
                    gridTemplateColumns: "repeat(auto-fill, minmax(300px, 1fr))",
                    gap: 2,
                }}
            >
                {children}
            </Box>
        </Box>
    );
}

export default function BoatPage() {
    const dispatch = useDispatch();
    const navigate = useNavigate();
    const { t } = useT();

    const go = (path) => () => {
        dispatch(setAuthData({ path: "loadingMessage", value: "Povezivanje na poslužitelj" }));
        dispatch(setAuthData({ path: "loading", value: true }));
        navigate(path);
    };

    // Upravljanje prodajom (što se mijenja u radu) pa šifarnici (matični
    // podaci) — isti redoslijed i grupe kao u padajućem izborniku.
    const sections = [
        {
            title: "Upravljanje prodajom",
            subtitle: "Plovidbeni redovi, obavijesti, izgled karte i integracije",
            tiles: [
                { title: t("boat.timetables.title"), subtitle: "Plovidbeni redovi i cijene", icon: PendingActionsIcon, path: "/boat/timetables" },
                { title: "Obavijesti", subtitle: "Obavijesti na web stranici", icon: CampaignIcon, path: "/boat/notices" },
                { title: "Predlošci karata", subtitle: "Izgled PDF karte po kanalu", icon: AssignmentIcon, path: "/boat/ticket_templates" },
                { title: "Integracije — AKD", subtitle: "SEOP i MOSI", icon: VerifiedUserIcon, path: "/boat/seop" },
            ],
        },
        {
            title: "Šifarnici",
            subtitle: "Matični podaci brodskog prijevoza",
            tiles: [
                { title: t("boat.lines.title"), subtitle: "Popis linija", icon: RouteIcon, path: "/boat/lines" },
                { title: t("boat.boats.title"), subtitle: "Brodovi", icon: DirectionsBoatIcon, path: "/boat/boats" },
                { title: t("boat.tickets_types.title"), subtitle: "Tipovi karata", icon: RecentActorsIcon, path: "/boat/tickets_types" },
                { title: t("boat.harbors.title"), subtitle: "Popis luka", icon: SailingIcon, path: "/boat/harbors" },
                { title: t("boat.regions.title"), subtitle: "Šifarnik lučkih uprava", icon: AnchorIcon, path: "/boat/regions" },
            ],
        },
    ];

    return (
        <Box sx={{ width: "100%", maxWidth: 1400 }}>
            <ModulZaglavlje modulKey="BOAT" />
            <Stack spacing={4}>
                {sections.map((section) => (
                    <Section key={section.title} title={section.title} subtitle={section.subtitle}>
                        {section.tiles.map((tile, i) => (
                            <TileCard
                                key={i}
                                icon={tile.icon}
                                title={tile.title}
                                subtitle={tile.subtitle}
                                onClick={go(tile.path)}
                            />
                        ))}
                    </Section>
                ))}
            </Stack>
        </Box>
    );
}
