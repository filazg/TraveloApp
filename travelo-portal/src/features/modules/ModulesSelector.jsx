import { Box, Card, CardActionArea, Stack, Typography } from "@mui/material";
import { useNavigate } from "react-router-dom";
import { useDispatch, useSelector } from "react-redux";
import { authSliceData, setAuthData } from "../auth/authSlice";
import { iconsMap } from "../../helpers/iconsMap";

// Per-module gradient; falls back to neutral blue for unknown acr.
const GRADIENT_BY_ACR = {
    TRAD: "linear-gradient(135deg,#1e3c72 0%,#2a5298 100%)",
    SALE: "linear-gradient(135deg,#4568dc 0%,#b06ab3 100%)",
    DISP: "linear-gradient(135deg,#134e5e 0%,#71b280 100%)",
    KAPETAN: "linear-gradient(135deg,#283048 0%,#859398 100%)",
    PLAN: "linear-gradient(135deg,#1e3c72 0%,#2a5298 100%)",
    BAOF: "linear-gradient(135deg,#ff6a00 0%,#ee0979 100%)",
    FINA: "linear-gradient(135deg,#f46b45 0%,#eea849 100%)",
    MANA: "linear-gradient(135deg,#0ba360 0%,#3cba92 100%)",
    REPO: "linear-gradient(135deg,#11998e 0%,#38ef7d 100%)",
    BUSL: "linear-gradient(135deg,#3a1c71 0%,#d76d77 100%)",
    BUSSALE: "linear-gradient(135deg,#7f00ff 0%,#e100ff 100%)",
    BUSDISP: "linear-gradient(135deg,#0f2027 0%,#2c5364 100%)",
    BUSDRV: "linear-gradient(135deg,#373b44 0%,#4286f4 100%)",
    BUSPRL: "linear-gradient(135deg,#16222a 0%,#3a6073 100%)",
    ADMIN: "linear-gradient(135deg,#232526 0%,#414345 100%)",
};

// Modul "Administracija" — NIJE u katalogu i NE može se dodijeliti korisniku;
// vidi ga isključivo ovaj korisnik. Gejtanje je po username-u (i ovdje i na
// samoj stranici /admin te na backendu).
const ADMIN_ONLY_USER = "nfilipec";
const ADMIN_MODULE = {
    key: "ADMIN",
    acr: "ADMIN",
    title: "Sistem",
    subtitle: "Sustav i desktop verzije",
    icon: "AdminPanelSettings",
    color: "#232526",
    path: "/admin",
    kind: "shared",
    // `groups` puni padajući izbornik u top baru (Topbar čita selectedFeature.groups),
    // isto kao katalog-moduli. Ikone moraju postojati u iconsMap.
    groups: [
        {
            label: "Sistem",
            icon: "AdminPanelSettings",
            items: [
                { label: "Desktop verzije", subtitle: "Objava verzija desktop aplikacije", icon: "Download", path: "/desk_updater" },
                { label: "Verzije aplikacija", subtitle: "Aktualna verzija desk/mobile i hitnost nadogradnje", icon: "SystemUpdate", path: "/admin/app_versions" },
                { label: "Prijave na sustav", subtitle: "Log prijava portal korisnika", icon: "RecentActors", path: "/admin/login_logs" },
                { label: "Uređaji i verzije", subtitle: "Stanje po uređaju — SN, spajanje, ažuriranje", icon: "Devices", path: "/admin/devices" },
                { label: "API partneri", subtitle: "Log spajanja partnera preko API-ja", icon: "Handshake", path: "/admin/api_logs" },
                { label: "Prekoračenja limita", subtitle: "Adrese preko dopuštenog pozivanja API-ja", icon: "AccessTime", path: "/admin/api_limits" },
                { label: "Komunikacija uređaja", subtitle: "Log poziva deska i mobilne prema poslužitelju", icon: "Sync", path: "/admin/terminal_logs" },
                { label: "SEOP servis", subtitle: "Novi (REST) ili stari (SOAP) AKD SEOP", icon: "Settings", path: "/admin/seop_protokol" },
            ],
        },
    ],
};
const DEFAULT_GRADIENT = "linear-gradient(135deg,#654ea3 0%,#eaafc8 100%)";

// Catalog uses `title: {hr,en}` and groups module type (shared|transport).
// Pick the localized string for the current UI language.
const pickLocalized = (val, lang) => {
    if (val == null) return "";
    if (typeof val === "string") return val;
    return val[lang] || val.hr || val.en || Object.values(val)[0] || "";
};

function ModuleCard({ m, disabled, onClick }) {
    const Icon = iconsMap[m.icon];
    const gradient = disabled
        ? "linear-gradient(135deg,#94a3b8 0%,#cbd5e1 100%)"
        : GRADIENT_BY_ACR[m.acr] || DEFAULT_GRADIENT;

    return (
        <Card
            sx={{
                width: "100%",
                height: 190,
                borderRadius: 4,
                background: gradient,
                position: "relative",
                overflow: "hidden",
                boxShadow: disabled ? "none" : "0 10px 30px rgba(15,23,42,0.16)",
                transition: "all .25s ease",
                opacity: disabled ? 0.55 : 1,
                "&:hover": disabled ? {} : {
                    transform: "translateY(-4px) scale(1.01)",
                    boxShadow: "0 18px 40px rgba(15,23,42,0.24)",
                },
                "&::before": {
                    content: '""',
                    position: "absolute",
                    inset: 0,
                    background: "radial-gradient(ellipse at top left, rgba(255,255,255,0.35), transparent 60%)",
                    pointerEvents: "none",
                },
                "&::after": {
                    content: '""',
                    position: "absolute",
                    right: -40, bottom: -40,
                    width: 180, height: 180, borderRadius: "50%",
                    background: "rgba(255,255,255,0.10)",
                    pointerEvents: "none",
                },
            }}
        >
            <CardActionArea disabled={disabled} onClick={onClick} sx={{ height: "100%" }}>
                <Stack direction="row" alignItems="center" spacing={2.5} sx={{ height: "100%", px: 3, position: "relative", zIndex: 1 }}>
                    <Box
                        sx={{
                            width: 84, height: 84,
                            borderRadius: 3,
                            backdropFilter: "blur(8px)",
                            background: "rgba(255,255,255,0.22)",
                            border: "1px solid rgba(255,255,255,0.35)",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "center",
                            boxShadow: "inset 0 1px 0 rgba(255,255,255,0.45)",
                            flexShrink: 0,
                        }}
                    >
                        {Icon && <Icon sx={{ color: "white", fontSize: 46 }} />}
                    </Box>
                    <Box sx={{ minWidth: 0, flex: 1 }}>
                        <Typography
                            sx={{
                                color: "white",
                                fontWeight: 900,
                                fontSize: 26,
                                lineHeight: 1.1,
                                textShadow: "0 1px 2px rgba(0,0,0,0.22)",
                            }}
                        >
                            {m.title}
                        </Typography>
                        {m.subtitle && (
                            <Typography sx={{ color: "rgba(255,255,255,0.9)", fontSize: 14, mt: 0.5 }}>
                                {m.subtitle}
                            </Typography>
                        )}
                    </Box>
                </Stack>
            </CardActionArea>
        </Card>
    );
}

export default function ModulesSelector() {
    const dispatch = useDispatch();
    const navigate = useNavigate();
    const authData = useSelector(authSliceData);

    const lang = authData?.selectedLanguage?.code || "hr";
    const catalog = authData?.modulesCatalog || { modules: [], enabled_modules: [] };
    const enabledSet = new Set(catalog.enabled_modules || []);

    // Modul koji korisniku nije dodijeljen se NE prikazuje. Prije je stajao
    // ugašen, pa je izgledao kao kvar: pločica je tu, klik ne radi, a nigdje ne
    // piše zašto. Sada naslovnica pokazuje samo ono što korisnik smije otvoriti.
    //
    // Korisnik bez ijednog upisanog prava ne vidi nijedan modul (dobije poruku
    // ispod). Prije je takav korisnik vidio SVE — djelatnik kojem pravo na
    // portal nije dodijeljeno (npr. samo operater deska/mobilne) otvarao je
    // cijeli portal.
    const perms = authData?.loggedUserData?.permissions || [];
    const jeDodijeljen = (m) => !!perms.find((perm) => perm.module_acr === m.acr);

    const handleClick = (m) => () => {
        dispatch(setAuthData({ path: "selectedFeature", value: m }));
        navigate(m.path);
    };

    // Localize titles + sort by `order`. Filter by enabled_modules (deploy-time
    // toggle) i po pravima prijavljenog korisnika.
    const visible = (catalog.modules || [])
        .filter((m) => enabledSet.has(m.key))
        .filter(jeDodijeljen)
        .map((m) => ({
            ...m,
            title: pickLocalized(m.title, lang),
            subtitle: pickLocalized(m.subtitle, lang),
        }))
        .sort((a, b) => (a.order ?? 100) - (b.order ?? 100));

    const transport = visible.filter((m) => m.kind === "transport");
    const basic = visible.filter((m) => m.kind === "shared");

    // Fallback to legacy hardcoded data if catalog hasn't loaded yet.
    //
    // Gleda se je li KATALOG prazan, ne je li `visible` prazan. Otkad se moduli
    // bez prava izbacuju, `visible` zna ostati prazan i kad je katalog uredno
    // stigao — korisnik jednostavno nema nijedan modul. Na staroj provjeri bi mu
    // se tada pokazao zamjenski popis, dakle svi moduli, i to bez ijednog prava.
    const useFallback = (catalog.modules || []).length === 0;
    const transportRender = useFallback ? (authData.transportmodulesData || []) : transport;
    const basicRender = useFallback ? (authData.basicModulesData || []) : basic;

    const jeAdmin = authData?.loggedUserData?.username === ADMIN_ONLY_USER;
    const nemaModula = !useFallback && transportRender.length === 0 && basicRender.length === 0 && !jeAdmin;

    return (
        <Box sx={{ width: { xs: "100%", md: "90%", xl: "70%" }, mt: 5 }}>
            {nemaModula && (
                <Card sx={{ p: 4, borderRadius: 4, textAlign: "center" }}>
                    <Typography sx={{ fontWeight: 700, fontSize: 20 }}>
                        Nemate dodijeljen nijedan modul
                    </Typography>
                    <Typography sx={{ color: "text.secondary", mt: 1 }}>
                        Za pristup portalu obratite se administratoru da vam dodijeli prava.
                    </Typography>
                </Card>
            )}

            {transportRender.length > 0 && (
                <>
                    <Typography variant="overline" sx={{ color: "text.secondary", fontWeight: 700, letterSpacing: 1.5 }}>
                        TRANSPORT
                    </Typography>
                    <Box
                        sx={{
                            mt: 1,
                            mb: 4,
                            display: "grid",
                            gridTemplateColumns: { xs: "1fr", md: "repeat(2, 1fr)" },
                            gap: 2.5,
                        }}
                    >
                        {transportRender.map((m) => (
                            <ModuleCard key={m.key || m.acr} m={m} disabled={false} onClick={handleClick(m)} />
                        ))}
                    </Box>
                </>
            )}

            {basicRender.length > 0 && (
                <>
                    <Typography variant="overline" sx={{ color: "text.secondary", fontWeight: 700, letterSpacing: 1.5 }}>
                        OSNOVNO
                    </Typography>
                    <Box
                        sx={{
                            mt: 1,
                            display: "grid",
                            gridTemplateColumns: { xs: "1fr", md: "repeat(2, 1fr)" },
                            gap: 2.5,
                        }}
                    >
                        {basicRender.map((m) => (
                            <ModuleCard key={m.key || m.acr} m={m} disabled={false} onClick={handleClick(m)} />
                        ))}
                    </Box>
                </>
            )}

            {jeAdmin && (
                <>
                    <Typography variant="overline" sx={{ color: "text.secondary", fontWeight: 700, letterSpacing: 1.5 }}>
                        SISTEM
                    </Typography>
                    <Box
                        sx={{
                            mt: 1,
                            display: "grid",
                            gridTemplateColumns: { xs: "1fr", md: "repeat(2, 1fr)" },
                            gap: 2.5,
                        }}
                    >
                        <ModuleCard m={ADMIN_MODULE} disabled={false} onClick={handleClick(ADMIN_MODULE)} />
                    </Box>
                </>
            )}
        </Box>
    );
}
