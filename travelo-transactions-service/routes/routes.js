const express = require('express');
const { addTerminalSaleController } = require('../controllers/dataControllers/terminalSaleControllers');
const { createPartnerSaleController, listTicketsForOrderController } = require('../controllers/dataControllers/partnerSaleControllers');
const { renderTicketsPdfController, ticketTemplateCatalogController, ticketTemplatePreviewController } = require('../controllers/dataControllers/ticketPdfController');
const { finalizeWebSaleController } = require('../controllers/dataControllers/finalizeWebSaleController');
const { renderInvoicePdfController } = require('../controllers/dataControllers/invoicePdfController');
const { renderPartnerInvoicePdfController, renderPartnerInvoiceDetailsPdfController } = require('../controllers/dataControllers/partnerInvoicePdfController');
const { renderCommissionReportPdfController, renderCommissionReportDetailsPdfController } = require('../controllers/dataControllers/commissionReportPdfController');
const { bumpSyncSignalController, getSyncSignalsController } = require('../controllers/dataControllers/syncSignalsController');
const { listInvoicesController } = require('../controllers/dataControllers/invoicesListController');
const { backfillInvoicesFiscalController } = require('../controllers/dataControllers/invoicesBackfillController');
const { getInvoiceDetailsController } = require('../controllers/dataControllers/invoiceDetailsController');
const { confirmInvoicePaymentController } = require('../controllers/dataControllers/invoicePaymentController');
const { generatePartnerInvoicesController, listPartnerInvoicesController, getPartnerInvoiceDetailsController, fiscalizePartnerInvoiceController } = require('../controllers/dataControllers/partnerInvoiceGeneratorController');
const { logTicketCopyPrintController, listTicketCopyPrintsController } = require('../controllers/dataControllers/ticketCopyPrintController');
const { listTicketValidationsController, listCopyConflictsController, listConflictTypesController } = require('../controllers/dataControllers/ticketValidationsController');
const { listSeopCardErrorsController } = require('../controllers/dataControllers/seopCardErrorsController');
const { listF2ErrorsController, resendF2Controller } = require('../controllers/dataControllers/f2ErrorsController');
const { listSeopOfflineSalesController } = require('../controllers/dataControllers/seopOfflineSalesController');
const { partnerCommissionController, partnerCommissionDetailsController } = require('../controllers/dataControllers/partnerCommissionController');
const {
    listPartnerCommissionReportsController,
    getPartnerCommissionReportDetailsController,
    generatePartnerCommissionReportsController,
} = require('../controllers/dataControllers/partnerCommissionReportsController');
const { listTicketsController } = require('../controllers/dataControllers/ticketsSearchController');
const { listValidatedTicketsController } = require('../controllers/dataControllers/validatedTicketsController');
const { cancelTicketsController } = require('../controllers/dataControllers/cancelTicketsController');
const { stornoCheckController, stornoAttemptController, listTicketStornosController } = require('../controllers/dataControllers/ticketStornoControllers');
const { harborTaxReportController } = require('../controllers/dataControllers/harborTaxReportController');
const { harborTaxPdfController } = require('../controllers/dataControllers/harborTaxPdfController');
const { finalizeTerminalSaleController } = require('../controllers/dataControllers/finalizeTerminalSaleController');
const { cancelSailingController, restoreSailingController, rescheduleSailingController, sendSailingMessageController } = require('../controllers/dataControllers/dispatcherController');
const { transferTicketsController } = require('../controllers/dataControllers/ticketTransferControllers');
const { ticketRoutesPeriodController } = require('../controllers/dataControllers/ticketRoutesPeriodController');
const { emailInvoiceTicketsController } = require('../controllers/dataControllers/emailInvoiceTicketsController');
const { emailOrderTicketsController } = require('../controllers/dataControllers/emailOrderTicketsController');
const { managementReportController } = require('../controllers/dataControllers/managementReportController');
const { validateTicketController } = require('../controllers/dataControllers/validateTicketController');
const { validationCountsController } = require('../controllers/dataControllers/validationCountsController');
const { ticketCountsController } = require('../controllers/dataControllers/ticketCountsController');
const { ticketTypeCountsController } = require('../controllers/dataControllers/ticketTypeCountsController');
const { listBuyersController } = require('../controllers/dataControllers/buyersListController');
const { yescorHealthController } = require('../controllers/dataControllers/yescorHealthController');
const { yescorTestSubmitController } = require('../controllers/dataControllers/yescorTestSubmitController');
const { upsertTerminalShiftController, listShiftsController } = require('../controllers/dataControllers/terminalShiftControllers');
const { apiCreateOrderController, apiGetOrderController, apiConfirmOrderController, apiCancelOrderController, apiTripDetailsController, apiTicketsPdfController, apiOrderDetailsController } = require('../controllers/dataControllers/apiOrderControllers');
const { dailyRealizationReportController, sendDailyRealizationToErpController } = require('../controllers/dataControllers/dailyRealizationReportController');
const { dailyRealizationDemoController, sendDailyRealizationDemoToErpController } = require('../controllers/dataControllers/dailyRealizationDemoController');
const { listPaymentOrdersController, getPaymentOrderController, createPaymentOrderController, setPaymentOrderStatusController, addPaymentOrderItemController, deletePaymentOrderItemController, paymentOrderXmlController } = require('../controllers/dataControllers/paymentOrderControllers');
const router = express.Router();

router
    .route('/add_terminal_sale')
    .post(addTerminalSaleController)

router
    .route('/partner_sale')
    .post(createPartnerSaleController)

router
    .route('/tickets')
    .get(listTicketsForOrderController)

router
    .route('/tickets_pdf/:order_uuid')
    .get(renderTicketsPdfController)

// Bulk varijanta — koristi se za "preuzmi sve karte" gumb na download stranici.
// Query: ?order_uuids=uuid1,uuid2,...  → vraća jedan PDF s kartama svih order-a.
// Katalog predlozaka PDF karte — portal ga cita da bi ponudio izbor.
router
    .route('/ticket_template_catalog')
    .get(ticketTemplateCatalogController)

// Ogledni PDF jednog predloska — portal ga otvara uz opis, da se izgled vidi
// prije nego se predlozak nekom kanalu ukljuci.
router
    .route('/ticket_template_preview')
    .get(ticketTemplatePreviewController)

router
    .route('/tickets_pdf')
    .get(renderTicketsPdfController)

router
    .route('/finalize_web_sale')
    .post(finalizeWebSaleController)

router
    .route('/invoice_pdf/:invoice_uuid')
    .get(renderInvoicePdfController)

router
    .route('/invoices')
    .get(listInvoicesController)

router
    .route('/invoices_backfill_fiscal')
    .post(backfillInvoicesFiscalController)

router
    .route('/invoice/:invoice_uuid')
    .get(getInvoiceDetailsController)

router
    .route('/invoice_payment_confirm')
    .post(confirmInvoicePaymentController)

router
    .route('/partner_invoices/generate')
    .post(generatePartnerInvoicesController)

router
    .route('/partner_invoices')
    .get(listPartnerInvoicesController)

// Racun i detalji u PDF-u: racun se salje partneru i ide u knjigovodstvo, a
// detalji su podloga uz njega.
router
    .route('/partner_invoice_pdf/:partner_invoice_uuid')
    .get(renderPartnerInvoicePdfController)

router
    .route('/partner_invoice_details_pdf/:partner_invoice_uuid')
    .get(renderPartnerInvoiceDetailsPdfController)

router
    .route('/partner_invoice/:partner_invoice_uuid')
    .get(getPartnerInvoiceDetailsController)

// Ponovno slanje izdanog racuna u YesCor — kad nocni prolaz nije uspio poslati.
router
    .route('/partner_invoice_fiscalize/:partner_invoice_uuid')
    .post(fiscalizePartnerInvoiceController)

// Obracun provizije partnerima koji prodaju u nase ime, na partnerskom
// prodajnom mjestu. Suprotan smjer od partnerskih racuna: mi placamo njima.
router
    .route('/partner_commission')
    .get(partnerCommissionController)

// Detalji obracuna — karta po karta, podloga za provjeru iznosa.
// Izvjestaj za proviziju kao dokument, i razrada uz njega.
router
    .route('/partner_commission_report_pdf')
    .get(renderCommissionReportPdfController)

router
    .route('/partner_commission_report_details_pdf')
    .get(renderCommissionReportDetailsPdfController)

router
    .route('/partner_commission_details')
    .get(partnerCommissionDetailsController)

// Generirani izvjestaji — zamrznute snimke po dinamici partnera. Cron ih radi
// nocu; POST je isti posao rucno, za provjeru ili ako je nocni prolaz propusten.
router
    .route('/partner_commission_reports')
    .get(listPartnerCommissionReportsController)
    .post(generatePartnerCommissionReportsController)

router
    .route('/partner_commission_report/:report_uuid')
    .get(getPartnerCommissionReportDetailsController)

// Evidencija ispisa kopija karata. POST javlja ispis i vraca redni broj i
// sufiks koji ide na papir; GET sluzi pregledu.
router
    .route('/validation_counts')
    .get(validationCountsController)

// Koliko je karata prodano po nozi polaska. Kapetanskom modulu za "Ocekivano",
// da broji karte umjesto da racuna razliku zauzetosti.
router
    .route('/ticket_counts')
    .get(ticketCountsController)

// Po vrsti karte: koliko karata zauzima mjesto i koliko je ocitano.
// Kapetanskom modulu za analitiku zauzetosti po vrsti karte.
router
    .route('/ticket_type_counts')
    .get(ticketTypeCountsController)

router
    .route('/ticket_copy_prints')
    .post(logTicketCopyPrintController)
    .get(listTicketCopyPrintsController)

// Evidencija validacija — svaki pokusaj, i neuspjesan. Podloga za modul
// KONTROLA u portalu.
router
    .route('/ticket_validations')
    .get(listTicketValidationsController)

// Karte kod kojih je uhvacen sukob original <-> kopija, jedan redak po karti.
router
    .route('/ticket_copy_conflicts')
    .get(listCopyConflictsController)

// Otocne karte izdane bez provjere (greske s povlastenim karticama).
router
    .route('/seop_card_errors')
    .get(listSeopCardErrorsController)

// Neuspjela F2 (YesCor) slanja — Kontrola → F2 greske.
router
    .route('/f2_errors')
    .get(listF2ErrorsController)

// Ponovno slanje racuna u YesCor iz Kontrole.
router
    .route('/f2_resend')
    .post(resendF2Controller)

// Povlastene karte prodane bez provjere u SEOP-u (offline prodaja). Zapis je
// sama karta — `seop_offline` na njoj — pa zasebne tablice nema.
router
    .route('/seop_offline_sales')
    .get(listSeopOfflineSalesController)

// Vrste sukoba za kartice u portalu — nazivi zive ovdje da se sucelje i pravila
// ne raziđu.
router
    .route('/ticket_conflict_types')
    .get(listConflictTypesController)

router
    .route('/tickets_search')
    .get(listTicketsController)

// Pregled validiranih karata po danu/razdoblju validacije (portal, Financije).
router
    .route('/validated_tickets')
    .get(listValidatedTicketsController)

// Signali za osvjezavanje uredaja — brojac po vrsti podatka.
router
    .route('/sync_signals')
    .get(getSyncSignalsController)
    .post(bumpSyncSignalController)

router
    .route('/cancel_tickets')
    .post(cancelTicketsController)

// Storno: provjera validacije prije storna i pregled za Kontrolu.
router
    .route('/storno_check')
    .post(stornoCheckController)

router
    .route('/storno_attempt')
    .post(stornoAttemptController)

router
    .route('/ticket_stornos')
    .get(listTicketStornosController)

router
    .route('/harbor_tax_report')
    .get(harborTaxReportController)

router
    .route('/harbor_tax_report_pdf')
    .get(harborTaxPdfController)

router
    .route('/finalize_terminal_sale')
    .post(finalizeTerminalSaleController)

router
    .route('/cancel_sailing')
    .post(cancelSailingController)

router
    .route('/restore_sailing')
    .post(restoreSailingController)

router
    .route('/reschedule_sailing')
    .post(rescheduleSailingController)

// Rute s kartama/validacijama u razdoblju — za izvještaj plovidbi (Financije).
router
    .route('/ticket_routes_period')
    .get(ticketRoutesPeriodController)

router
    .route('/transfer_tickets')
    .post(transferTicketsController)

router
    .route('/send_sailing_message')
    .post(sendSailingMessageController)

router
    .route('/email_invoice_tickets')
    .post(emailInvoiceTicketsController)

// Karte narudzbe e-mailom putniku (partnerska prodaja, bez racuna).
router
    .route('/email_order_tickets')
    .post(emailOrderTicketsController)

router
    .route('/management_report')
    .get(managementReportController)

router
    .route('/validate_ticket')
    .post(validateTicketController)

router
    .route('/buyers')
    .get(listBuyersController)

router
    .route('/yescor_health')
    .get(yescorHealthController)

router
    .route('/yescor_test_submit')
    .get(yescorTestSubmitController)

// Platni nalozi — povrati kupcu, po provideru (SEPA, MONRI, OTP_POS, SEVENPAY).
router
    .route('/payment_orders')
    .get(listPaymentOrdersController)
    .post(createPaymentOrderController)

router
    .route('/payment_order/:payment_order_uuid')
    .get(getPaymentOrderController)

router
    .route('/payment_order_xml/:payment_order_uuid')
    .get(paymentOrderXmlController)

router
    .route('/payment_order_status')
    .post(setPaymentOrderStatusController)

router
    .route('/payment_order_items')
    .post(addPaymentOrderItemController)

router
    .route('/payment_order_item_delete')
    .post(deletePaymentOrderItemController)

router
    .route('/terminal_shift')
    .post(upsertTerminalShiftController)

router
    .route('/shifts')
    .get(listShiftsController)

// API channel (T4B Transport API v1.05) — partner orders
router
    .route('/api_create_order')
    .post(apiCreateOrderController)

router
    .route('/api_get_order')
    .post(apiGetOrderController)

router
    .route('/api_confirm_order')
    .post(apiConfirmOrderController)

router
    .route('/api_cancel_order')
    .post(apiCancelOrderController)

router
    .route('/api_trip_details')
    .post(apiTripDetailsController)

router
    .route('/api_tickets_pdf')
    .post(apiTicketsPdfController)

router
    .route('/api_order_details')
    .post(apiOrderDetailsController)

// Reports — daily realisation (Finance → Izvještaji)
router
    .route('/daily_realization')
    .get(dailyRealizationReportController)

router
    .route('/daily_realization/send_to_erp')
    .post(sendDailyRealizationToErpController)

router
    .route('/daily_realization_demo')
    .get(dailyRealizationDemoController)

router
    .route('/daily_realization_demo/send_to_erp')
    .post(sendDailyRealizationDemoToErpController)

module.exports = router
