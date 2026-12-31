const express = require('express');
const { listVoyagePlansController, upsertVoyagePlanController, setVoyagePlanActiveController, voyagePlansForUserController } = require("../controllers/dataControllers/voyagePlansControllers");
const { getBoatsDataController, addBoatDataController, updateBoatDataController } = require('../controllers/dataControllers/boatControllers');
const { getHarborsDataController, addHarborDataController, updateHarborDataController } = require('../controllers/dataControllers/harborsControllers');
const { getLinesDataController, addLineDataController, updateLineDataController } = require('../controllers/dataControllers/linesControllers');
const { getRegionsDataController, addRegionDataController, updateRegionDataController } = require('../controllers/dataControllers/regionsControllers');
const { getTicketsTypesDataController, addTicketTypeDataController, updateTicketTypeDataController } = require('../controllers/dataControllers/ticketTypesControllers');
const { getTimetableDataController, getTimetableDetailsController, addTimetableDataController } = require('../controllers/dataControllers/timetablesControllers');
const { getSalesRoutesController, getAllSalesRoutesController, getSalesRoutesByUuidsController, cancelSalesRoutesBatchController, rescheduleSalesRoutesBatchController } = require('../controllers/dataControllers/salesRoutesController');
const { getDeparturesController, getDepartureByUuidController, getRoutesByDepartureController, getRouteByUuidController } = require('../controllers/dataControllers/departuresControllers');
const { lookupRoutesController, getSailingsController, getSailingDetailsController, startSailingController, updateLegStatusController, cancelHarborArrivalController, changeBoatController } = require('../controllers/dataControllers/sailingControllers');
const { listTicketTemplatesController, getTicketTemplateController, upsertTicketTemplateController } = require('../controllers/dataControllers/ticketTemplatesControllers');
const { getSeopSettingsController, getSeopSettingsInternalController, updateSeopSettingsController, setSeopCertController, setSeopProtokolController } = require('../controllers/dataControllers/seopSettingsControllers');
const { getSeopRightDiscountsController, updateSeopRightDiscountsController } = require('../controllers/dataControllers/seopRightDiscountsControllers');
const { createAkdLogController, listAkdLogsController } = require('../controllers/dataControllers/akdLogsControllers');
const { getMosiSettingsController, getMosiSettingsInternalController, updateMosiSettingsController, setMosiCertController } = require('../controllers/dataControllers/mosiSettingsControllers');
const { listAkdCertFilesController, getAkdCertFileController, saveAkdCertFileController } = require('../controllers/dataControllers/akdCertFilesControllers');
const router = express.Router();

// Predlozak PDF karte po prodajnom kanalu. Postavku cita transactions servis
// pri svakom crtanju PDF-a; portal je ureduje kroz karticu Predlosci.
router
    .route('/ticket_templates')
    .get(listTicketTemplatesController)
    .post(upsertTicketTemplateController)

router
    .route('/ticket_templates/:channel')
    .get(getTicketTemplateController)

// SEOP (AKD) — postavke veze i odluka o tome sto se salje. Portal ih ureduje,
// akd servis ih cita pri svakoj dojavi. Interna ruta vraca i lozinke, pa ide
// samo servisima, ne portalu.
router
    .route('/seop_settings')
    .get(getSeopSettingsController)
    .post(updateSeopSettingsController)

router
    .route('/seop_settings/internal')
    .get(getSeopSettingsInternalController)

router
    .route('/seop_settings/cert')
    .post(setSeopCertController)

// Izbor SEOP servisa (rest | soap). Zove ga samo portal BFF iz modula Sistem.
router
    .route('/seop_settings/protokol')
    .post(setSeopProtokolController)

// Popusti po pravu na povlasteni prijevoz — koriste se kad se SEOP ne moze
// pitati (blagajna/mobilna bez mreze). Portal ih ureduje, akd servis ih cita i
// prosljeduje uredajima uz katalog prava.
// Zapis poziva prema AKD-u. Upisuje akd servis, cita portal (Sistem -> AKD log).
router
    .route('/akd_logs')
    .get(listAkdLogsController)
    .post(createAkdLogController)

router
    .route('/seop_right_discounts')
    .get(getSeopRightDiscountsController)
    .post(updateSeopRightDiscountsController)

// MOSI (AKD) — dojava koristenja invalidskih povlastica. Isti obrazac kao SEOP.
router
    .route('/mosi_settings')
    .get(getMosiSettingsController)
    .post(updateMosiSettingsController)

router
    .route('/mosi_settings/internal')
    .get(getMosiSettingsInternalController)

router
    .route('/mosi_settings/cert')
    .post(setMosiCertController)

// Kriptirani AKD certifikati za više app VM-ova — zove samo akd servis.
router
    .route('/akd_cert_files')
    .get(listAkdCertFilesController)
    .post(saveAkdCertFileController)

router
    .route('/akd_cert_files/:name')
    .get(getAkdCertFileController)

module.exports = router

router
    .route('/boats')
        .get(getBoatsDataController)
        .post(addBoatDataController)
        .patch(updateBoatDataController)

router
    .route('/harbors')
        .get(getHarborsDataController)
        .post(addHarborDataController)
        .patch(updateHarborDataController)

router
    .route('/lines')
        .get(getLinesDataController)
        .post(addLineDataController)
        .patch(updateLineDataController)

router
    .route('/regions')
        .get(getRegionsDataController)
        .post(addRegionDataController)
        .patch(updateRegionDataController)

router
    .route('/tickets_types')
        .get(getTicketsTypesDataController)
        .post(addTicketTypeDataController)
        .patch(updateTicketTypeDataController)

router
    .route('/timetables')
        .get(getTimetableDataController)
        .post(addTimetableDataController)

router
    .route('/timetable_details')
        .post(getTimetableDetailsController)

router
    .route('/sales_routes')
    .get(getAllSalesRoutesController)
    .post(getSalesRoutesController)

router
    .route('/sales_routes/by_uuids')
    .post(getSalesRoutesByUuidsController)

router
    .route('/sales_routes/cancel_batch')
    .patch(cancelSalesRoutesBatchController)

router
    .route('/sales_routes/reschedule_batch')
    .patch(rescheduleSalesRoutesBatchController)

router
    .route('/departures')
    .get(getDeparturesController)

router
    .route('/departures/:uuid')
    .get(getDepartureByUuidController)

router
    .route('/departures/:uuid/routes')
    .get(getRoutesByDepartureController)

router
    .route('/routes/lookup')
    .post(lookupRoutesController)

router
    .route('/routes/:uuid')
    .get(getRouteByUuidController)

// Plan plovidbe (kapetan, posada, brod u razdoblju).
router
    .route('/voyage_plans')
    .get(listVoyagePlansController)
    .post(upsertVoyagePlanController)

router
    .route('/voyage_plans/for_user')
    .get(voyagePlansForUserController)

router
    .route('/voyage_plans/:uuid/active')
    .patch(setVoyagePlanActiveController)

router
    .route('/sailings')
    .get(getSailingsController)

router
    .route('/sailings/:uuid')
    .get(getSailingDetailsController)

router
    .route('/sailing/start')
    .post(startSailingController)

router
    .route('/sailing/update_leg')
    .post(updateLegStatusController)

router
    .route('/sailing/cancel_arrival')
    .post(cancelHarborArrivalController)

router
    .route('/dispatcher/change_boat')
    .post(changeBoatController)
