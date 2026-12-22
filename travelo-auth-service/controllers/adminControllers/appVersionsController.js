// Verzije terminalskih aplikacija (Sistem → Verzije aplikacija) i "pravilo
// nadogradnje" koje terminal dobije u odgovoru na heartbeat.
//
// Admin endpointe zove web_portal-service (BFF) izravno; on ograničava pristup
// na administratora. Vidi model appVersions.models.js za značenje razina.

const KLIJENTI = ["desk", "mobile"];
const RAZINE = ["obavijest", "preporuceno", "vazno", "kriticno"];

// "1.0.16" vs "1.0.9" — usporedba po brojčanim dijelovima (ne kao tekst).
// Nebrojčani ostatak (npr. "-beta") se zanemaruje.
const dijelovi = (v) => String(v || "").trim().split(/[.\-+]/).map((x) => parseInt(x, 10)).map((n) => (Number.isFinite(n) ? n : 0));
const usporediVerzije = (a, b) => {
    const pa = dijelovi(a), pb = dijelovi(b);
    const n = Math.max(pa.length, pb.length, 3);
    for (let i = 0; i < n; i++) {
        const d = (pa[i] || 0) - (pb[i] || 0);
        if (d) return d > 0 ? 1 : -1;
    }
    return 0;
};
const ispravnaVerzija = (v) => /^\d+(\.\d+){1,3}$/.test(String(v || "").trim());

// Razina zapisa u ovom trenutku: 'vazno' s prošlim rokom postaje 'kriticno'.
const razinaSad = (zapis, sad = new Date()) => {
    if (zapis.level === "vazno" && zapis.rok && new Date(zapis.rok) <= sad) return "kriticno";
    return RAZINE.includes(zapis.level) ? zapis.level : "obavijest";
};

// Pravilo za terminal: iz svih aktivnih verzija klijenta NOVIJIH od verzije
// terminala. null = terminal je ažuran (ili nema objavljenih verzija).
//   { latest_version, level, message, rok, file: { name, sha256, size } | null }
const izracunajPravilo = (zapisi, client, appVersion, sad = new Date()) => {
    if (!appVersion) return null;
    const novije = zapisi
        .filter((z) => z.is_active && z.client === client && usporediVerzije(z.version, appVersion) > 0)
        .sort((a, b) => usporediVerzije(b.version, a.version));
    if (!novije.length) return null;
    const najnovija = novije[0];
    // Najviša razina među svim preskočenim verzijama; poruka uz razinu je iz
    // zapisa koji je tu razinu odredio (zašto je hitno), inače iz najnovije.
    let level = "obavijest";
    let izvor = najnovija;
    for (const z of novije) {
        const r = razinaSad(z, sad);
        if (RAZINE.indexOf(r) > RAZINE.indexOf(level)) { level = r; izvor = z; }
    }
    // Najbliži rok koji još nije prošao (da terminal može pisati "do ...").
    const rokovi = novije
        .filter((z) => z.level === "vazno" && z.rok && new Date(z.rok) > sad)
        .map((z) => new Date(z.rok).getTime());
    return {
        latest_version: najnovija.version,
        level,
        message: (izvor.message || najnovija.message || "").trim() || null,
        rok: rokovi.length ? new Date(Math.min(...rokovi)).toISOString() : null,
        file: najnovija.file_name
            ? { name: najnovija.file_name, sha256: najnovija.file_sha256 || null, size: najnovija.file_size ? Number(najnovija.file_size) : null, url: najnovija.file_url || null }
            : null,
    };
};

const ucitajAktivne = async (AppVersionsModel) =>
    (await AppVersionsModel.findAll({ where: { is_active: true }, raw: true }));

// GET /admin/app_versions — sve verzije (i neaktivne), najnovije prvo.
const listAppVersionsController = async (req, res) => {
    try {
        const { AppVersionsModel } = req.app.locals.models;
        const rows = await AppVersionsModel.findAll({ raw: true });
        rows.sort((a, b) => a.client.localeCompare(b.client) || usporediVerzije(b.version, a.version));
        return res.status(200).json({ versions: rows });
    } catch (error) {
        console.log("listAppVersionsController error:", error?.message || error);
        return res.status(500).json({ message: "Internal error" });
    }
};

// POST /admin/app_versions — novi zapis ili izmjena (s id). Tijelo:
// { id?, client, version, level, message, rok, file_name, file_sha256, file_size, is_active, username }
const saveAppVersionController = async (req, res) => {
    try {
        const { AppVersionsModel } = req.app.locals.models;
        const b = req.body?.body || req.body || {};
        const client = String(b.client || "").trim();
        const version = String(b.version || "").trim();
        const level = String(b.level || "").trim();
        if (!KLIJENTI.includes(client)) return res.status(400).json({ message: "Nepoznata aplikacija (desk ili mobile)." });
        if (!ispravnaVerzija(version)) return res.status(400).json({ message: "Verzija mora biti oblika 1.0.20." });
        if (!RAZINE.includes(level)) return res.status(400).json({ message: "Nepoznata razina." });
        if (client === "mobile" && !b.file_name) return res.status(400).json({ message: "Za mobilnu aplikaciju treba učitati APK." });

        const podaci = {
            client,
            version,
            level,
            message: b.message ? String(b.message).trim() : null,
            rok: level === "vazno" && b.rok ? new Date(b.rok) : null,
            file_name: b.file_name || null,
            file_sha256: b.file_sha256 || null,
            file_size: b.file_size || null,
            file_url: b.file_url || null,
            is_active: b.is_active === undefined ? true : !!b.is_active,
        };
        if (podaci.rok && Number.isNaN(podaci.rok.getTime())) return res.status(400).json({ message: "Neispravan rok." });

        // Ista verzija istog klijenta smije postojati samo jednom.
        const isti = await AppVersionsModel.findOne({ where: { client, version } });
        if (isti && String(isti.id) !== String(b.id || "")) {
            return res.status(400).json({ message: `Verzija ${version} za ${client} već postoji.` });
        }

        let zapis;
        if (b.id) {
            zapis = await AppVersionsModel.findByPk(b.id);
            if (!zapis) return res.status(404).json({ message: "Zapis ne postoji." });
            await zapis.update(podaci);
        } else {
            zapis = await AppVersionsModel.create({ ...podaci, created_by: b.username || null });
        }
        return res.status(200).json({ version: zapis.toJSON() });
    } catch (error) {
        console.log("saveAppVersionController error:", error?.message || error);
        return res.status(500).json({ message: "Internal error" });
    }
};

// POST /admin/app_versions/delete — { id }. Briše zapis (APK na feedu ostaje
// dok se ne ukloni na stranici).
const deleteAppVersionController = async (req, res) => {
    try {
        const { AppVersionsModel } = req.app.locals.models;
        const b = req.body?.body || req.body || {};
        const n = await AppVersionsModel.destroy({ where: { id: b.id } });
        return res.status(200).json({ deleted: n });
    } catch (error) {
        console.log("deleteAppVersionController error:", error?.message || error);
        return res.status(500).json({ message: "Internal error" });
    }
};

// GET /admin/device_states — zadnje stanje po uređaju (jedan redak po TID-u)
// uz SN, vrijeme zadnjeg spajanja i promjene verzije te pravilo koje bi uređaj
// sad dobio (ažuran / obavijest / ... / kritično).
const getDeviceStatesController = async (req, res) => {
    try {
        const { DeviceConnectionsModel, TerminalsModel, AppVersionsModel } = req.app.locals.models;
        const [uredjaji, terminali, verzije] = await Promise.all([
            DeviceConnectionsModel.findAll({ raw: true }),
            TerminalsModel.findAll({ attributes: ["tid", "serial_number", "is_active"], raw: true }),
            ucitajAktivne(AppVersionsModel),
        ]);
        const poTid = new Map(terminali.map((t) => [t.tid, t]));
        const sad = new Date();
        const devices = uredjaji.map((d) => {
            const t = poTid.get(d.tid) || {};
            return {
                ...d,
                registered_serial: t.serial_number || null,
                terminal_active: t.is_active ?? null,
                update: izracunajPravilo(verzije, d.client, d.app_version, sad),
            };
        });
        devices.sort((a, b) => new Date(b.last_seen || 0) - new Date(a.last_seen || 0));
        return res.status(200).json({ devices });
    } catch (error) {
        console.log("getDeviceStatesController error:", error?.message || error);
        return res.status(500).json({ message: "Internal error" });
    }
};

module.exports = {
    KLIJENTI,
    RAZINE,
    usporediVerzije,
    izracunajPravilo,
    ucitajAktivne,
    listAppVersionsController,
    saveAppVersionController,
    deleteAppVersionController,
    getDeviceStatesController,
};
