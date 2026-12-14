// Ocjena odgovora OTP POS terminala (ECR-POS protokol v1.38, polje 6 Transaction flag).
// Zastavica je mjerodavna: odobreno je 01/02/99 bez obzira na tekst poruke,
// a za odbijene se poruka gradi iz zastavice jer terminal često ne pošalje displayMessage.

export const ODOBRENE_ZASTAVICE = ["01", "02", "99"];

const OPIS_ZASTAVICE = {
    "00": "Neispravan format zahtjeva prema terminalu",
    "03": "Potrebna glasovna autorizacija",
    "04": "Terminal je odbio transakciju",
    "05": "Potreban ručni unos podataka kartice",
    "06": "Autorizacija nije uspjela",
    "07": "Kartica je na crnoj listi",
    "08": "Kartica nije podržana",
    "09": "Kartica je istekla",
    "10": "Neispravan broj kartice",
    "11": "Kartica još nije aktivirana",
    "12": "Kartica je blokirana",
    "13": "Nema papira u terminalu",
    "14": "Potrebna online autorizacija",
    "15": "Greška veze terminala s bankom",
    "16": "Transakcija nije dopuštena",
    "17": "Neispravan iznos",
    "18": "Ne postoji takva transakcija",
    "19": "Potrebno odobrenje nadzornika",
    "20": "Ključ nije učitan na terminalu",
    "21": "Zastarjela crna lista na terminalu",
    "30": "Nedostaje broj loyalty kartice",
    "50": "Transakciju je prekinuo korisnik",
    "60": "Potrebna prijava terminala (logon)",
};

// povrat=true: kod povrata terminal traži PIN za povrat; krivi PIN vraća 04.
export function ocijeniPosOdgovor(payment, { povrat = false } = {}) {
    if (!payment?.ok) {
        // fail() iz IPC-a vraća { message, details }; details nosi stvarni razlog.
        const e = payment?.error;
        const tekst = typeof e === "string" ? e : (e?.details || e?.message);
        return { ok: false, message: tekst || "Došlo je do greške pri komunikaciji s terminalom." };
    }
    const data = payment.data || {};
    const flag = data.transactionFlag || "";
    const poruka = (data.displayMessage || "").trim();

    if (ODOBRENE_ZASTAVICE.includes(flag)) {
        return { ok: true, data };
    }
    if (poruka === "ALREADY REF") {
        return { ok: false, message: "Na ovu kartičnu transakciju povrat je već napravljen — drugi povrat na karticu nije moguć. Odaberite drugo sredstvo povrata." };
    }

    let opis = OPIS_ZASTAVICE[flag] || "Transakcija nije odobrena";
    if (povrat && flag === "04") {
        opis += " (npr. krivo unesen PIN za povrat). Pokušajte ponovno";
    }
    const dodatak = poruka ? ` – ${poruka}` : "";
    const radnja = povrat ? "Povrat na karticu nije odobren" : "Kartično plaćanje nije odobreno";
    return { ok: false, message: `${radnja}: ${opis}${dodatak} (kod ${flag || "?"}).` };
}
