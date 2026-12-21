// Razine nadogradnje terminalskih aplikacija — isto značenje kao u auth-service
// (appVersions.models.js) i na desku/mobileu.
export const RAZINE = [
    {
        value: "obavijest",
        label: "Obavijest",
        color: "info",
        opis: "Traka s obaviješću o novoj verziji; operater je može zatvoriti. Preuzimanje pokreće operater.",
    },
    {
        value: "preporuceno",
        label: "Preporučeno",
        color: "primary",
        opis: "Traka ostaje vidljiva dok se uređaj ne nadogradi. Preuzimanje pokreće operater.",
    },
    {
        value: "vazno",
        label: "Važno",
        color: "warning",
        opis: "Traka + upozorenje pri svakoj prijavi. S rokom: nakon roka vrijedi kao kritično.",
    },
    {
        value: "kriticno",
        label: "Kritično",
        color: "error",
        opis: "Nova prodaja je zabranjena dok se uređaj ne nadogradi. Zatvaranje smjene i slanje računa rade.",
    },
];

export const razina = (v) => RAZINE.find((r) => r.value === v) || null;

export const KLIJENTI = [
    { value: "mobile", label: "Mobilna aplikacija" },
    { value: "desk", label: "Desktop aplikacija" },
];
