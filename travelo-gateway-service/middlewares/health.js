const net = require("net");

// GET /healthz — provjera za load balancer: je li OVAJ app VM spreman za
// promet. Gateway odgovara samo ako su ključni servisi na istom stroju živi
// (TCP veza na njihov port), inače 503 pa ih LB preskače dok se ne oporave.
//
// akd namjerno nije u popisu: SEOP ide kroz tunel iz ureda, a da akd padne na
// oba VM-a, LB bi izbacio oba stroja i zaustavio svu prodaju zbog jedne
// integracije.
//
// Popis se mijenja kroz HEALTH_PORTS="naziv:port,naziv:port" (npr. kad se
// servis seli na drugi port). Portovi su lokalni — svaki VM vrti puni stack.
const ZADANO = "control:5000,auth:5200,web_portal:6010,terminals:6020,web_sales:6030,api:6040,backoffice:7010,boat:7020,transactions:7030,sales:7040,booking:7060";
const ROK_MS = 1500;

const popis = () => String(process.env.HEALTH_PORTS || ZADANO)
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
        const [naziv, port] = s.split(":");
        return { naziv, port: Number(port) };
    })
    .filter((s) => s.naziv && s.port > 0);

const zivo = (port) => new Promise((resolve) => {
    const sock = net.connect({ host: "127.0.0.1", port });
    const kraj = (ok) => { sock.destroy(); resolve(ok); };
    sock.setTimeout(ROK_MS, () => kraj(false));
    sock.once("connect", () => kraj(true));
    sock.once("error", () => kraj(false));
});

const healthz = async (_req, res) => {
    const servisi = popis();
    const rezultati = await Promise.all(servisi.map(async (s) => ({ ...s, ok: await zivo(s.port) })));
    const pali = rezultati.filter((r) => !r.ok).map((r) => r.naziv);
    res.set("cache-control", "no-store");
    res.status(pali.length ? 503 : 200).json({
        ok: pali.length === 0,
        ...(pali.length ? { pali } : {}),
        provjereno: rezultati.length,
    });
};

module.exports = { healthz };
