const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

// Ključ kojim uređaji iste tvrtke potpisuju poruke u lokalnoj mreži (UDP
// broadcast validacija između skenera na istom routeru). Bez potpisa bi bilo
// tko na istom Wi-Fi-ju mogao poslati lažnu "validaciju" i blokirati putnika.
//
// Tajna se stvara sama pri prvom pozivu i čuva na poslužitelju (izvan gita) —
// ne treba je nigdje upisivati (osim kad radi više VM-ova — vidi ucitajTajnu). Ključ po tvrtki je HMAC tajne i OIB-a, pa se
// uređaji različitih tvrtki ne razumiju. Promjena tajne (brisanje datoteke)
// mijenja ključ svima; uređaji ga dobiju pri sljedećoj sinkronizaciji.
const DATOTEKA = path.join(__dirname, "..", "data", "lan_sync_secret");
let tajna = null;

// Više app VM-ova (produkcija): tajna MORA biti ista na svima, inače uređaji
// spojeni na različite VM-ove dobiju različite ključeve i ne razumiju se. Tada
// se zadaje kroz env LAN_SYNC_SECRET (npr. `openssl rand -hex 32`), isto na
// svim VM-ovima. Bez nje (test, jedan VM) vrijedi datoteka kao dosad.
const ucitajTajnu = () => {
    if (tajna) return tajna;
    const izOkoline = String(process.env.LAN_SYNC_SECRET || "").trim();
    if (izOkoline) {
        tajna = izOkoline;
        return tajna;
    }
    try {
        tajna = fs.readFileSync(DATOTEKA, "utf8").trim();
    } catch (_) {
        tajna = crypto.randomBytes(32).toString("hex");
        try {
            fs.mkdirSync(path.dirname(DATOTEKA), { recursive: true });
            fs.writeFileSync(DATOTEKA, tajna, { mode: 0o600 });
        } catch (e) {
            console.log("tajna za lokalnu mrezu nije spremljena:", e?.message || e);
        }
    }
    return tajna;
};

const lanSyncKljuc = (oibTvrtke) => {
    if (!oibTvrtke) return "";
    return crypto.createHmac("sha256", ucitajTajnu()).update(`lan-sync:${oibTvrtke}`).digest("hex");
};

module.exports = { lanSyncKljuc };
