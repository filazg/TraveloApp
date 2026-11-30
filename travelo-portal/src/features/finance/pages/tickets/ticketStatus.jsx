import { Box } from "@mui/material";

// Status karte i njegova oznaka — dijele ih Pregled karata, detalji karte i
// karte na računu.

// Status karte ne piše svi isto: POS šalje ISSUED / VALIDATE / CANCELED,
// validacija upisuje "validated", storno "canceled", otkaz polaska
// "trip_canceled", a partnerski računi "issued". Svedi na jedan skup da
// filtriranje po tabovima ne ovisi o tome tko je redak upisao.
export const STATUS_ALIASES = {
    ISSUED: "issued",
    CREATED: "issued",
    VALIDATE: "validated",
    VALIDATED: "validated",
    CANCELED: "canceled",
    CANCELLED: "canceled",
    TRIP_CANCELED: "trip_canceled",
};
export const normStatus = (t) => {
    const raw = String(t?.status || "").trim().toUpperCase();
    // Storno se u nekim putanjama vidi samo po zastavicama, bez statusa.
    if (!raw) return t?.is_canceled ? "canceled" : "issued";
    return STATUS_ALIASES[raw] || raw.toLowerCase();
};

// Naziv i boja statusa u tablici.
export const STATUS_DISPLAY = {
    issued: { label: "Izdana", fg: "#1b5e20", bg: "#c8e6c9" },
    validated: { label: "Validirana", fg: "#0d47a1", bg: "#bbdefb" },
    trip_canceled: { label: "Otkazan polazak", fg: "#e65100", bg: "#ffe0b2" },
    canceled: { label: "Stornirana", fg: "#b71c1c", bg: "#ffcdd2" },
};

// Obojena oznaka statusa — u tablici i u detaljima karte.
export const statusOznaka = (row) => {
    const cfg = STATUS_DISPLAY[normStatus(row)] || { label: row?.status || "—", fg: "#5c646a", bg: "#f0f0f0" };
    return (
        <Box
            component="span"
            sx={{
                display: "inline-block",
                width: "100%",
                textAlign: "center",
                fontWeight: 600,
                color: cfg.fg,
                backgroundColor: cfg.bg,
                px: 1,
            }}
        >
            {cfg.label}
        </Box>
    );
};

// Storno se smije nad izdanom kartom i kartom otkazanog polaska; validirana
// je iskorištena, stornirana već razriješena.
export const smijeStorno = (t) => ["issued", "trip_canceled"].includes(normStatus(t));
