const { systemSettingsDataModel } = require("../db/models/Settings.cjs");

// Najuža širina sadržaja na kojoj prodajni ekran stane cijel (u CSS pikselima):
//   stupci 445 + 430 + 430 + 213 = 1518, plus 3 razmaka po 16 = 1566
//   + padding glavnog dijela 2×16 = 1598
//   + padding oko cijelog ekrana 2×16 = 1630
// Stupci imaju fiksne širine i ne skupljaju se, a okvir je overflow:hidden, pa
// se ispod te širine stupac Plaćanje odreže s desne strane.
//
// Dodanih 16px je zaliha: na točno 1630 grid je bio širok koliko i stupci u
// pikselu, pa je zaokruživanje znalo prelomiti redak.
const CONTENT_MIN_WIDTH = 1646;

const NAJMANJE = 0.5;
const NAJVISE = 1.5;

// Na manjim ekranima (npr. 1366×768) prozor ne može biti širok 1646, pa se
// umjesto rezanja cijeli prikaz smanji dok raspored ne stane. Postotak iz
// postavki sustava vrijedi samo dok stane — veći se spušta na najveći mogući,
// da stupac Plaćanje nikad ne završi izvan ekrana.
let prozor = null;
let odabrano = null; // postotak iz postavki; null = automatski

const izracunaj = (sirina, postotak) => {
  const stane = Math.min(NAJVISE, Math.max(NAJMANJE, Math.floor((sirina / CONTENT_MIN_WIDTH) * 1000) / 1000));
  const zeljeno = postotak ? postotak / 100 : 1;
  return { stane, faktor: Math.min(stane, Math.max(NAJMANJE, zeljeno)) };
};

const primijeni = () => {
  // Minimiziran prozor javlja širinu 0; mjeri se tek kad se vrati.
  if (!prozor || prozor.isDestroyed() || prozor.isMinimized()) return;
  const [sirina] = prozor.getContentSize();
  if (!sirina) return;
  prozor.webContents.setZoomFactor(izracunaj(sirina, odabrano).faktor);
};

const ucitajPostavku = async () => {
  try {
    const n = Number((await systemSettingsDataModel.findOne())?.display_scale);
    odabrano = Number.isFinite(n) && n > 0 ? n : null;
  } catch (error) {
    console.log("veličina prikaza nije pročitana:", error?.message || error);
  }
  primijeni();
};

const pratiProzor = (win) => {
  prozor = win;
  win.on("resize", primijeni);
  win.on("restore", primijeni);
  win.webContents.on("did-finish-load", primijeni);
  ucitajPostavku();
};

// Za postavke: koliko najviše stane na ovaj ekran i što se trenutno koristi.
const getDisplayScale = () => {
  if (!prozor || prozor.isDestroyed()) return null;
  const { stane, faktor } = izracunaj(prozor.getContentSize()[0], odabrano);
  return { stane: Math.floor(stane * 100), trenutno: Math.floor(faktor * 100) };
};

module.exports = { pratiProzor, ucitajPostavku, getDisplayScale };
