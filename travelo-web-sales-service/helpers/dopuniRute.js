const axios = require("axios");
const { getCoreServiceConfigData } = require("../controllers/configSyncController");

// Dopuni kopiju ruta onima koje joj nedostaju.
//
// Kopija se puni samo vazecim rutama, pa polazak koji je bio otkazan u trenutku
// punjenja u njoj ne postoji. Povrat u prodaju i pomak samo mijenjaju postojece
// zapise — bez ovoga takav polazak ostane izvan prodaje, a poziv svejedno prode.
// Ruta se uzima iz maticnog plovidbenog reda, gdje je promjena vec upisana.
//
// Vraca broj dodanih ruta. Ruta koju maticni servis ne vrati nije za prodaju
// (otkazana ili joj red nije aktivan). Greska se baca — pozivatelj mora javiti
// da kopija nije azurirana.
const dopuniRute = async (RoutesModel, uuids) => {
    const postojece = await RoutesModel.findAll({ where: { uuid: uuids }, attributes: ["uuid"], raw: true });
    const ima = new Set(postojece.map((r) => r.uuid));
    const nedostaju = uuids.filter((u) => !ima.has(u));
    if (!nedostaju.length) return 0;

    const coreConfig = await getCoreServiceConfigData();
    const resp = await axios.post(
        `${coreConfig?.services?.boat?.url}/sales_routes/by_uuids`,
        { route_uuids: nedostaju },
        { timeout: 8000, validateStatus: () => true }
    );
    const rute = resp.data?.data?.routes;
    if (!Array.isArray(rute)) {
        throw new Error(`rute koje nedostaju nisu dohvacene iz plovidbenog reda (HTTP ${resp.status})`);
    }
    // Kljuc `id` dolazi iz maticne baze, pa dvostruki upis (npr. istodobno
    // povlacenje cijelog reda) baza sama preskoci.
    if (rute.length) await RoutesModel.bulkCreate(rute, { ignoreDuplicates: true });
    return rute.length;
};

module.exports = { dopuniRute };
