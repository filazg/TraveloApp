const { readConfig } = require("../config/configResolver");

// Lozinka više ne živi u repo-u. JSON config ima db_pass:"" — runtime injektira
// vrijednost iz process.env.DB_PASS (postavlja se u pm2 ecosystemu ili .env-u
// na samoj VM). Ako env nije postavljen, vraćamo prazan string i klijenti
// padaju na DB connection — to je signal da je env zaboravljen.
//
// Profile support: consumer može poslati { service, profile } u body. `_profiles`
// blok u config fileu definira `db_name_prefix` koji se prependa na db_name.
// Bez profila ili s "default" profilom — ponašanje 100% backward kompatibilno.
// Pristupni podaci iz okoline (produkcija: JSON nema ni domaćina ni korisnika ni
// lozinke). Redoslijed za svako polje:
//   1. DB_<SERVIS>_<POLJE>  npr. DB_AUTH_SERVICE_PASS, DB_BOAT_SERVICE_USER
//      — uvijek vrijedi (zaseban korisnik/lozinka po servisu)
//   2. vrijednost iz JSON-a
//   3. DB_<POLJE>           npr. DB_HOST, DB_USER, DB_PASS — samo ako je u
//      JSON-u prazno (zajednička vrijednost za sve servise; DB_PASS kao dosad)
// Polja: HOST, PORT, NAME, USER, PASS.
const POLJA = { HOST: "db_host", PORT: "db_port", NAME: "db_name", USER: "db_username", PASS: "db_pass" };
const primijeniEnv = (out, servis) => {
    const pre = `DB_${String(servis || "").toUpperCase()}_`;
    for (const [env, polje] of Object.entries(POLJA)) {
        const poServisu = process.env[pre + env];
        const opce = process.env[`DB_${env}`];
        if (poServisu) out[polje] = poServisu;
        else if (!out[polje] && opce) out[polje] = opce;
    }
    if (out.db_port) out.db_port = Number(out.db_port) || out.db_port;
};

const getDatabaseConfigController = async (req, res) => {
    try {
        const data = req.body || {};
        const config = await readConfig("databases_configs");
        const entry = config[data.service];
        if (!entry) {
            return res.send(undefined);
        }
        const out = { ...entry };

        const requested = (data.profile || process.env.TRAVELO_PROFILE || "default").trim();
        const profiles = config._profiles || {};
        const profile = profiles[requested] || profiles.default || {};
        const prefix = profile.db_name_prefix || "";
        if (prefix && out.db_name) {
            out.db_name = `${prefix}${out.db_name}`;
        }
        out.profile = requested;

        primijeniEnv(out, data.service);
        res.send(out);
    } catch (error) {
        console.log("getDatabaseConfigController error:", error?.message || error);
        res.status(500).send({ status: 500, error: "failed to read databases config" });
    }
};

module.exports = { getDatabaseConfigController };
