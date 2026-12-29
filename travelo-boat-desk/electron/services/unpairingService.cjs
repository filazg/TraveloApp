// Uklanjanje uparivanja: blagajna se vraća na ekran uparivanja s praznim
// podacima, da se može upariti s drugim uređajem ili drugom okolinom.
//
// Redoslijed je bitan: prvo se sve pošalje i provjeri, zatim se cijela baza
// spremi kao kopija, i tek onda se podaci brišu — u jednoj transakciji. Ako
// bilo koji korak padne, uparivanje ostaje kakvo je bilo.
const path = require("path");
const fs = require("fs");
const { app } = require("electron");
const { Op, fn, col } = require("sequelize");
const { sequelize } = require("../db/index.cjs");
const { pairingDataModel } = require("../db/models/Pairing.cjs");
const { systemSettingsDataModel } = require("../db/models/Settings.cjs");
const { operatorSettingsModel } = require("../db/models/OperatorSettings.cjs");
const { companyModel } = require("../db/models/BasicData.cjs");
const { invoicesModel, stornoAttemptsModel } = require("../db/models/InvoicesData.cjs");
const { shiftModel } = require("../db/models/ShiftsData.cjs");
const { ticketCopyPrintsModel } = require("../db/models/TicketCopyPrints.cjs");
const { deviceNumberingModel } = require("../db/models/DeviceNumbering.cjs");
const { syncPendingInvoicesService, syncPendingCopyPrintsService, getNextInvoiceNumbersService } = require("./invoiceDataService.cjs");
const { syncPendingShiftsService } = require("./shiftsDataService.cjs");
const { startSyncStreamService, stopSyncStreamService } = require("./syncStreamService.cjs");

// Ovo ostaje: postavke računala (printer, POS, čitač, adresa), osobne postavke
// operatera i zapamćena numeracija. Sve ostalo pripada uparenom uređaju.
const OSTAJE = [systemSettingsDataModel, operatorSettingsModel, deviceNumberingModel];

const provjeriSmjene = async () => {
  const otvorene = await shiftModel.findAll({ where: { shift_open: true } });
  if (!otvorene.length) return;
  const tko = otvorene.map((s) => [s.operater_name, s.operater_surname].filter(Boolean).join(" ") || s.operater_username);
  throw new Error(`Prvo zatvorite smjenu (otvorena: ${[...new Set(tko)].join(", ")}).`);
};

const nijePoslano = (stupac) => ({ [Op.or]: [{ [stupac]: null }, { [stupac]: { [Op.ne]: "SEND" } }] });

const provjeriNeposlano = async () => {
  const [racuni, smjene, kopije, pokusaji] = await Promise.all([
    invoicesModel.count({ where: nijePoslano("invoice_send") }),
    shiftModel.count({ where: nijePoslano("shift_send") }),
    ticketCopyPrintsModel.count({ where: { synced: false } }),
    stornoAttemptsModel.count(),
  ]);
  const popis = [["računi", racuni], ["smjene", smjene], ["kopije karata", kopije], ["pokušaji storna", pokusaji]]
    .filter(([, n]) => n > 0)
    .map(([naziv, n]) => `${naziv}: ${n}`);
  if (popis.length) {
    throw new Error(`Poslužitelju još nije poslano sve (${popis.join(", ")}). Provjerite mrežu i pokušajte ponovno.`);
  }
};

// Sljedeći broj po naplatnom uređaju, za ovu godinu.
const procitajNumeraciju = async () => {
  const year = new Date().getFullYear();
  const redci = await invoicesModel.findAll({
    attributes: [
      "invoice_billing_device_uuid",
      [fn("MAX", col("invoice_no")), "max_no"],
      [fn("MAX", col("invoice_fiskal_no")), "max_fiskal"],
    ],
    where: { invoice_year: year, invoice_billing_device_uuid: { [Op.ne]: null } },
    group: ["invoice_billing_device_uuid"],
    raw: true,
  });
  const poUredaju = new Map(redci.map((r) => [r.invoice_billing_device_uuid, {
    next_invoice_no: (Number(r.max_no) || 0) + 1,
    next_invoice_fiskal_no: (Number(r.max_fiskal) || 0) + 1,
  }]));
  // Za trenutni uređaj vrijedi i početak numeracije upisan u postavkama.
  const uuid = (await companyModel.findOne())?.billing_device_uuid;
  if (uuid) {
    const brojevi = await getNextInvoiceNumbersService();
    if (brojevi?.error) throw new Error(`Numeracija računa nije pročitana: ${brojevi.error}`);
    poUredaju.set(uuid, {
      next_invoice_no: brojevi.next_invoice_no,
      next_invoice_fiskal_no: brojevi.next_invoice_fiskal_no,
    });
  }
  return [...poUredaju].map(([billing_device_uuid, b]) => ({ billing_device_uuid, year, ...b }));
};

const zapamtiNumeraciju = async (numeracija, transaction) => {
  for (const n of numeracija) {
    const where = { billing_device_uuid: n.billing_device_uuid, year: n.year };
    const postoji = await deviceNumberingModel.findOne({ where, transaction });
    if (!postoji) { await deviceNumberingModel.create(n, { transaction }); continue; }
    await postoji.update({
      next_invoice_no: Math.max(postoji.next_invoice_no, n.next_invoice_no),
      next_invoice_fiskal_no: Math.max(postoji.next_invoice_fiskal_no, n.next_invoice_fiskal_no),
    }, { transaction });
  }
};

const spremiKopiju = async (tid, backendUrl) => {
  const mapa = path.join(app.getPath("userData"), "arhiva");
  fs.mkdirSync(mapa, { recursive: true });
  const cisto = (v) => String(v || "").replace(/^https?:\/\//i, "").replace(/[^a-z0-9.-]+/gi, "_").replace(/^_+|_+$/g, "");
  const d = new Date();
  const dva = (n) => String(n).padStart(2, "0");
  const vrijeme = `${d.getFullYear()}${dva(d.getMonth() + 1)}${dva(d.getDate())}-${dva(d.getHours())}${dva(d.getMinutes())}${dva(d.getSeconds())}${String(d.getMilliseconds()).padStart(3, "0")}`;
  const datoteka = path.join(mapa, ["travelo", cisto(tid), cisto(backendUrl), vrijeme].filter(Boolean).join("-") + ".sqlite");
  const put = sequelize.escape(datoteka);
  // VACUUM INTO daje cjelovitu kopiju i dok je baza otvorena.
  await sequelize.query(`VACUUM INTO ${put}`);
  // Kopija se otvori i prebroji prije nego se išta obriše.
  await sequelize.query(`ATTACH DATABASE ${put} AS kopija`);
  try {
    for (const tablica of ["invoices", "tickets", "shifts"]) {
      const [[r]] = await sequelize.query(
        `SELECT (SELECT COUNT(*) FROM main."${tablica}") AS ovdje, (SELECT COUNT(*) FROM kopija."${tablica}") AS ondje`);
      if (Number(r.ovdje) !== Number(r.ondje)) throw new Error(`Kopija podataka nije potpuna (${tablica}).`);
    }
  } finally {
    await sequelize.query("DETACH DATABASE kopija");
  }
  return datoteka;
};

let uTijeku = false;

const unpairDeviceService = async () => {
  if (uTijeku) throw new Error("Uklanjanje uparivanja je već u tijeku.");
  uTijeku = true;
  try {
    const uparivanje = await pairingDataModel.findOne();
    if (!uparivanje?.token) throw new Error("Blagajna nije uparena.");
    const postavke = await systemSettingsDataModel.findOne();

    await provjeriSmjene();
    await syncPendingInvoicesService();
    await syncPendingShiftsService();
    await syncPendingCopyPrintsService();
    await provjeriNeposlano();

    // Javljanje promjena s dosadašnjeg poslužitelja ne smije u pola brisanja
    // ponovno napuniti podatke.
    stopSyncStreamService();
    const numeracija = await procitajNumeraciju();
    const kopija = await spremiKopiju(uparivanje.tid, postavke?.backend_url);
    await sequelize.transaction(async (transaction) => {
      await zapamtiNumeraciju(numeracija, transaction);
      for (const model of Object.values(sequelize.models)) {
        if (!OSTAJE.includes(model)) await model.destroy({ where: {}, transaction });
      }
      // Početak numeracije vrijedi za uređaj koji se uklanja, ne za sljedeći.
      await systemSettingsDataModel.update(
        { next_invoice_no: null, next_invoice_fiskal_no: null, next_invoice_year: null },
        { where: {}, transaction });
    });
    return { tid: uparivanje.tid, kopija };
  } finally {
    uTijeku = false;
    // Bez uparivanja veza se ne otvara, samo čeka novo.
    startSyncStreamService();
  }
};

module.exports = { unpairDeviceService };
