import { useSelector } from "react-redux";
import { useLocation, Navigate, Outlet } from "react-router-dom";
import { authSliceData } from "./authSlice";

// Zaštita ruta po pravima: stranica modula otvara se samo korisniku kojem je
// taj modul dodijeljen (users_permissions.module_acr). Bez ovoga je naslovnica
// skrivala module, ali upisom adrese u preglednik (npr. /portal/finance) moglo
// se otvoriti bilo što.
//
// Modul se prepoznaje po prvom dijelu putanje — isti kao `path` modula u
// katalogu (travelo-control-service/config/modules_configs.json). Popis je
// namjerno ovdje, a ne iz kataloga: katalog stiže tek nakon prijave/osvježenja,
// a zaštita mora vrijediti odmah i kad dohvat kataloga ne uspije.
const MODUL_PO_PUTANJI = {
    backoffice: "BAOF",
    finance: "FINA",
    management: "MANA",
    boat: "TRAD",
    sales: "SALE",
    dispatcher: "DISP",
    sailing: "KAPETAN",
    voyage_plans: "PLAN",
    provjera_stanja: "STAN",
    downloads: "DOWN",
    kontrola: "KONT",
};

// Sistem (Administracija, Desktop verzije) nije u katalogu ni u pravima —
// vidi ga samo ovaj korisnik, kao i na naslovnici i na samim stranicama.
const ADMIN_ONLY_USER = "nfilipec";
const SAMO_ADMIN = new Set(["admin", "desk_updater"]);

const RequireModule = () => {
    const location = useLocation();
    const authData = useSelector(authSliceData);
    const user = authData?.loggedUserData;
    const segment = location.pathname.split("/").filter(Boolean)[0] || "";

    let dopusteno;
    if (SAMO_ADMIN.has(segment)) {
        dopusteno = user?.username === ADMIN_ONLY_USER;
    } else if (MODUL_PO_PUTANJI[segment]) {
        const acr = MODUL_PO_PUTANJI[segment];
        dopusteno = (user?.permissions || []).some((p) => p.module_acr === acr);
    } else {
        // Putanja koja ne pripada nijednom modulu — nepoznato se ne otvara.
        dopusteno = false;
    }

    return dopusteno ? <Outlet /> : <Navigate to="/home" replace />;
};

export default RequireModule;
