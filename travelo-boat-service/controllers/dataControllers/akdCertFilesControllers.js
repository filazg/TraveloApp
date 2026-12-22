// Kriptirani AKD certifikati (vidi dbModels/akdCertFiles.models.js). Zove ih
// samo akd servis (interno, server-to-server).

const imeOk = (v) => /^[A-Za-z0-9._-]+$/.test(String(v || ""));

// GET /akd_cert_files — popis bez sadržaja (ime, sha256, vrijeme).
const listAkdCertFilesController = async (req, res) => {
    const { AkdCertFilesModel } = req.app.locals.models;
    try {
        const files = await AkdCertFilesModel.findAll({ attributes: ["name", "sha256", "updatedAt"], raw: true });
        res.send({ status: 200, data: { files } });
    } catch (error) {
        console.log("listAkdCertFilesController error:", error?.message || error);
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

// GET /akd_cert_files/:name — jedan zapis s kriptiranim sadržajem.
const getAkdCertFileController = async (req, res) => {
    const { AkdCertFilesModel } = req.app.locals.models;
    try {
        if (!imeOk(req.params.name)) return res.status(400).send({ status: 400, data: { message: "neispravno ime" } });
        const f = await AkdCertFilesModel.findOne({ where: { name: req.params.name }, raw: true });
        if (!f) return res.status(404).send({ status: 404, data: { message: "nema" } });
        res.send({ status: 200, data: { file: { name: f.name, sadrzaj: f.sadrzaj, sha256: f.sha256 } } });
    } catch (error) {
        console.log("getAkdCertFileController error:", error?.message || error);
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

// POST /akd_cert_files — { name, sadrzaj, sha256 } (upsert po imenu).
const saveAkdCertFileController = async (req, res) => {
    const { AkdCertFilesModel } = req.app.locals.models;
    try {
        const d = req.body?.body || req.body || {};
        if (!imeOk(d.name) || !d.sadrzaj || !d.sha256) {
            return res.status(400).send({ status: 400, data: { message: "name, sadrzaj i sha256 su obavezni" } });
        }
        const postoji = await AkdCertFilesModel.findOne({ where: { name: d.name } });
        if (postoji) await postoji.update({ sadrzaj: d.sadrzaj, sha256: d.sha256 });
        else await AkdCertFilesModel.create({ name: d.name, sadrzaj: d.sadrzaj, sha256: d.sha256 });
        res.send({ status: 200, data: { name: d.name } });
    } catch (error) {
        console.log("saveAkdCertFileController error:", error?.message || error);
        res.status(500).send({ status: 500, data: { message: error.message } });
    }
};

module.exports = { listAkdCertFilesController, getAkdCertFileController, saveAkdCertFileController };
