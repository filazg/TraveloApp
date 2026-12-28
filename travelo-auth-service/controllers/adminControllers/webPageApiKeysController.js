// Sistem → Web Page API: ključevi za javnu web stranicu klijenta.
//
// Admin endpointe zove web_portal-service (BFF), koji pristup ograničava na
// administratora. Interne (/internal/...) zove web-sales-service: popis
// aktivnih ključeva (samo hash + origini) i zbirni broj poziva.
const crypto = require("crypto");

const sha256 = (s) => crypto.createHash("sha256").update(String(s)).digest("hex");

// "https://krilo.hr, https://www.krilo.hr/" → "https://krilo.hr,https://www.krilo.hr"
// Origin je samo shema + host (+ port): putanje i kosa crta na kraju se miču.
const ociscenaPorijekla = (v) => {
    const out = [];
    for (const dio of String(v || "").split(/[\s,]+/)) {
        if (!dio) continue;
        let o;
        try { o = new URL(dio).origin; } catch { throw new Error(`Neispravna adresa stranice: ${dio}`); }
        if (!/^https?:\/\//.test(o)) throw new Error(`Adresa mora počinjati s https:// — ${dio}`);
        if (!out.includes(o)) out.push(o);
    }
    return out.join(",");
};

const bezTajni = (r) => ({
    id: r.id,
    naziv: r.naziv,
    key_prefix: r.key_prefix,
    allowed_origins: r.allowed_origins || "",
    is_active: r.is_active,
    last_used_at: r.last_used_at,
    calls_total: Number(r.calls_total) || 0,
    created_by: r.created_by,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
});

// GET /admin/web_page_api_keys
const listWebPageApiKeysController = async (req, res) => {
    try {
        const { WebPageApiKeysModel } = req.app.locals.models;
        const rows = await WebPageApiKeysModel.findAll({ raw: true, order: [["createdAt", "DESC"]] });
        return res.status(200).json({ keys: rows.map(bezTajni) });
    } catch (error) {
        console.log("listWebPageApiKeysController error:", error?.message || error);
        return res.status(500).json({ message: "Internal error" });
    }
};

// POST /admin/web_page_api_keys/create — { naziv, allowed_origins, username }
// Vraća PUN ključ samo ovdje, jednom.
const createWebPageApiKeyController = async (req, res) => {
    try {
        const { WebPageApiKeysModel } = req.app.locals.models;
        const b = req.body?.body || req.body || {};
        const naziv = String(b.naziv || "").trim();
        if (!naziv) return res.status(400).json({ message: "Upiši naziv (npr. krilo.hr — izrađivač stranice)." });
        let origins;
        try { origins = ociscenaPorijekla(b.allowed_origins); } catch (e) { return res.status(400).json({ message: e.message }); }
        const kljuc = crypto.randomBytes(24).toString("hex");
        const zapis = await WebPageApiKeysModel.create({
            naziv,
            key_hash: sha256(kljuc),
            key_prefix: kljuc.slice(0, 6),
            allowed_origins: origins || null,
            is_active: true,
            created_by: b.username || null,
        });
        return res.status(200).json({ key: bezTajni(zapis.get({ plain: true })), api_key: kljuc });
    } catch (error) {
        console.log("createWebPageApiKeyController error:", error?.message || error);
        return res.status(500).json({ message: "Internal error" });
    }
};

// POST /admin/web_page_api_keys/save — { id, naziv, allowed_origins, is_active }
const saveWebPageApiKeyController = async (req, res) => {
    try {
        const { WebPageApiKeysModel } = req.app.locals.models;
        const b = req.body?.body || req.body || {};
        const zapis = await WebPageApiKeysModel.findByPk(b.id);
        if (!zapis) return res.status(404).json({ message: "Ključ ne postoji." });
        const izmjene = {};
        if (b.naziv !== undefined) {
            const naziv = String(b.naziv || "").trim();
            if (!naziv) return res.status(400).json({ message: "Naziv ne smije biti prazan." });
            izmjene.naziv = naziv;
        }
        if (b.allowed_origins !== undefined) {
            try { izmjene.allowed_origins = ociscenaPorijekla(b.allowed_origins) || null; } catch (e) { return res.status(400).json({ message: e.message }); }
        }
        if (b.is_active !== undefined) izmjene.is_active = !!b.is_active;
        await zapis.update(izmjene);
        return res.status(200).json({ key: bezTajni(zapis.get({ plain: true })) });
    } catch (error) {
        console.log("saveWebPageApiKeyController error:", error?.message || error);
        return res.status(500).json({ message: "Internal error" });
    }
};

// POST /admin/web_page_api_keys/delete — { id }
const deleteWebPageApiKeyController = async (req, res) => {
    try {
        const { WebPageApiKeysModel } = req.app.locals.models;
        const b = req.body?.body || req.body || {};
        const n = await WebPageApiKeysModel.destroy({ where: { id: b.id } });
        return res.status(200).json({ deleted: n });
    } catch (error) {
        console.log("deleteWebPageApiKeyController error:", error?.message || error);
        return res.status(500).json({ message: "Internal error" });
    }
};

// GET /internal/web_page_api_keys — za web-sales: samo aktivni, bez ičega
// osim hasha i origina (ključ se u bazi ionako ne čuva).
const activeWebPageApiKeysController = async (req, res) => {
    try {
        const { WebPageApiKeysModel } = req.app.locals.models;
        const rows = await WebPageApiKeysModel.findAll({ where: { is_active: true }, attributes: ["id", "key_hash", "allowed_origins"], raw: true });
        return res.status(200).json({
            keys: rows.map((r) => ({ id: r.id, hash: r.key_hash, origins: String(r.allowed_origins || "").split(",").filter(Boolean) })),
        });
    } catch (error) {
        console.log("activeWebPageApiKeysController error:", error?.message || error);
        return res.status(500).json({ message: "Internal error" });
    }
};

// POST /internal/web_page_api_keys/usage — { usage: { "<id>": { calls, last } } }
// web-sales šalje zbroj poziva otprilike jednom u minuti.
const usageWebPageApiKeysController = async (req, res) => {
    try {
        const { WebPageApiKeysModel } = req.app.locals.models;
        const usage = (req.body?.body || req.body || {}).usage || {};
        for (const [id, u] of Object.entries(usage)) {
            const calls = Math.max(0, Math.min(1e7, Number(u?.calls) || 0));
            if (!calls) continue;
            const last = u?.last ? new Date(u.last) : new Date();
            await WebPageApiKeysModel.increment({ calls_total: calls }, { where: { id: Number(id) } });
            await WebPageApiKeysModel.update({ last_used_at: Number.isNaN(last.getTime()) ? new Date() : last }, { where: { id: Number(id) } });
        }
        return res.status(200).json({ ok: true });
    } catch (error) {
        console.log("usageWebPageApiKeysController error:", error?.message || error);
        return res.status(500).json({ message: "Internal error" });
    }
};

module.exports = {
    listWebPageApiKeysController,
    createWebPageApiKeyController,
    saveWebPageApiKeyController,
    deleteWebPageApiKeyController,
    activeWebPageApiKeysController,
    usageWebPageApiKeysController,
    sha256,
};
