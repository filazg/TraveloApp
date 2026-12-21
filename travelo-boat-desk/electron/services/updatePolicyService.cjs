// electron/services/updatePolicyService.cjs
//
// Pravilo nadogradnje koje poslužitelj vrati uz heartbeat (Sistem → Verzije
// aplikacija u portalu): { latest_version, level, message, rok, file }.
//
// Razine: obavijest | preporuceno | vazno | kriticno. Kod 'kriticno' blagajna
// ne izdaje nove račune dok se ne nadogradi (storno, zatvaranje smjene i slanje
// računa rade). 'vazno' s prošlim rokom vrijedi kao kritično.
//
// Pravilo se sprema u userData, pa vrijedi i bez mreže i nakon restarta; čim
// aplikacija dođe na tu (ili noviju) verziju, pravilo samo prestaje vrijediti.

const fs = require("fs");
const path = require("path");
const { execFile } = require("child_process");
const { app, BrowserWindow } = require("electron");

const FILE = () => path.join(app.getPath("userData"), "update_policy.json");

const dijelovi = (v) => String(v || "").trim().split(/[.\-+]/).map((x) => parseInt(x, 10) || 0);
function usporediVerzije(a, b) {
  const pa = dijelovi(a), pb = dijelovi(b);
  for (let i = 0; i < Math.max(pa.length, pb.length, 3); i++) {
    const d = (pa[i] || 0) - (pb[i] || 0);
    if (d) return d > 0 ? 1 : -1;
  }
  return 0;
}

let spremljeno; // undefined = još nije pročitano s diska

function procitaj() {
  if (spremljeno !== undefined) return spremljeno;
  try {
    spremljeno = JSON.parse(fs.readFileSync(FILE(), "utf-8"))?.update || null;
  } catch {
    spremljeno = null;
  }
  return spremljeno;
}

// Trenutno pravilo za OVU verziju aplikacije (ili null ako je ažurna).
function getPolicy() {
  const u = procitaj();
  if (!u || !u.latest_version) return null;
  if (usporediVerzije(app.getVersion(), u.latest_version) >= 0) return null;
  let level = u.level;
  if (level === "vazno" && u.rok && new Date(u.rok) <= new Date()) level = "kriticno";
  return { ...u, level, current_version: app.getVersion() };
}

function prodajaBlokirana() {
  return getPolicy()?.level === "kriticno";
}

function posalji() {
  const p = getPolicy();
  for (const w of BrowserWindow.getAllWindows()) {
    try { w.webContents.send("app:updatePolicy", p); } catch { /* ignore */ }
  }
}

// Odgovor heartbeata. `update` === undefined znači da poslužitelj (stariji)
// pravilo ne šalje — tada se spremljeno ne dira.
function setFromServer(update) {
  if (update === undefined) return;
  spremljeno = update || null;
  try { fs.writeFileSync(FILE(), JSON.stringify({ update: spremljeno, saved_at: new Date().toISOString() })); } catch { /* ignore */ }
  posalji();
}

// Serijski broj računala (BIOS) — za pregled uređaja u portalu. Jednom po
// pokretanju; ako ga nema ili PowerShell ne odgovori, šalje se null.
let snPromise = null;
function getSerialNumber() {
  if (snPromise) return snPromise;
  snPromise = new Promise((resolve) => {
    if (process.platform !== "win32") return resolve(null);
    execFile(
      "powershell.exe",
      ["-NoProfile", "-NonInteractive", "-Command", "(Get-CimInstance Win32_BIOS).SerialNumber"],
      { timeout: 8000, windowsHide: true },
      (err, stdout) => {
        const sn = String(stdout || "").trim();
        // Generički OEM zapisi nisu SN.
        if (err || !sn || /^(to be filled|default string|system serial number|none|0+)$/i.test(sn)) return resolve(null);
        resolve(sn.slice(0, 100));
      }
    );
  });
  return snPromise;
}

module.exports = { getPolicy, prodajaBlokirana, setFromServer, getSerialNumber, usporediVerzije };
