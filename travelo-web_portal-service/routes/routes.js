const express = require('express');
const { handleGetCompanyFeature, handleUpdateCompanyFeature } = require('../features/backoffice/companyHandlers');
const { handleGetBusinessPremisesFeature, handleAddBusinessPremisesFeature, handleUpdateBusinessPremisesFeature } = require('../features/backoffice/businessPremisesHandlers');
const { handleGetPaymentMethodsFeature, handleAddPaymentMethodsFeature, handleUpdatePaymentMethodsFeature } = require('../features/backoffice/paymentMethodsHandlers');
const { handleGetPaymentTypesFeature } = require('../features/backoffice/paymentTypesHandlers');
const { handleListPaymentTypesAdmin, handleSavePaymentType, handleDeletePaymentType, handleListDeviceSerialNumbersAdmin, handleSaveDeviceSerialNumber, handleDeleteDeviceSerialNumber } = require('../features/system/sifarniciHandlers');
const { handleGetUsersFeature, handleAddUsersFeature, handleUpdateUsersFeature } = require('../features/backoffice/usersHandlers');
const { handleGetBillingDevicesFeature, handleAddBillingDevicesFeature, handleUpdateBillingDevicesFeature, handleGetNextTidFeature, handleGetNextOtpFeature, handleGetDeviceModelsFeature, handleGetDeviceSerialNumbersFeature } = require('../features/backoffice/billingDevicesHandlers');
const { handleAddTimetablesFeatures, handleGetTimetablesFeature, handleGetTimetableDetailsFeatures } = require('../features/boat/timetablesHandlers');
const { handleGetHarborsFeature, handleAddHarborFeature, handleUpdateHarborFeature } = require('../features/boat/harborsHandlers');
const { handleGetBoatsFeature, handleAddBoatsFeature, handleUpdateBoatsFeature } = require('../features/boat/boatsHandlers');
const { handleGetLinesFeature, handleAddLinesFeature, handleUpdateLinesFeature } = require('../features/boat/linesHandlers');
const { handleGetRegionsFeature, handleAddRegionFeature, handleUpdateRegionFeature } = require('../features/boat/regionsHandlers');
const { handleGetTicketTemplatesFeature, handleUpsertTicketTemplateFeature, handleTicketTemplatePreviewFeature } = require('../features/boat/ticketTemplatesHandlers');
const { handleGetSeopSettingsFeature, handleUpdateSeopSettingsFeature, handleUploadSeopCertFeature, handleSeopTestFeature, handleGetSeopRightDiscountsFeature, handleUpdateSeopRightDiscountsFeature, handleGetMosiSettingsFeature, handleUpdateMosiSettingsFeature, handleUploadMosiCertFeature, handleMosiTestFeature } = require('../features/boat/seopSettingsHandlers');
const { handleGetTicketTypesFeature, handleAddTicketTypesFeature, handleUpdateTicketTypesFeature } = require('../features/boat/ticketTypesHandlers');
const { handleGetPartnersFeature, handleAddPartnerFeature, handleUpdatePartnerrFeature } = require('../features/backoffice/partnersHandlers');
const { handleGetAddressbookFeature, handleAddAddressbookFeature, handleUpdateAddressbookFeature, handleSyncAddressbookFromSaopFeature } = require('../features/backoffice/addressbookHandlers');
const { handleGetSudregFeature } = require('../features/backoffice/sudregHandlers');
const { handleGetSeyforCodebookFeature } = require('../features/backoffice/seyforCodebookHandlers');
const { handleGetHolidaysFeature, handleAddHolidaysFeature, handleUpdateHolidaysFeature } = require('../features/backoffice/holidaysHandlers');
const { handleGetWebNoticesFeature, handleAddWebNoticeFeature, handleUpdateWebNoticeFeature } = require('../features/backoffice/webNoticesHandlers');
const { handleGetStornoPercentagesFeature, handleAddStornoPercentageFeature, handleUpdateStornoPercentageFeature } = require('../features/backoffice/stornoPercentagesHandlers');
const { handleGetCountriesFeature, handleAddCountryFeature, handleUpdateCountryFeature } = require('../features/backoffice/countriesHandlers');
const { handleGetChannelSettingsFeature, handleGetChannelSettingFeature, handleUpsertChannelSettingFeature } = require('../features/backoffice/channelSettingsHandlers');
const { handleGetAccountsFeature, handleAddAccountFeature, handleUpdateAccountFeature, handleGetAccountMappingsFeature, handleUpsertAccountMappingFeature } = require('../features/backoffice/accountsHandlers');
const { handleGetDailyRealizationFeature, handleSendDailyRealizationToErpFeature, handleGetDailyRealizationDemoFeature, handleSendDailyRealizationDemoToErpFeature } = require('../features/transactions/dailyRealizationHandlers');
const { handleGetInvoicesFeature, handleGetInvoicePdfFeature, handleGetInvoiceDetailsFeature, handleEmailInvoiceTicketsFeature, handleConfirmInvoicePaymentFeature } = require('../features/transactions/invoicesHandlers');
const { handleGetManagementReportFeature } = require('../features/transactions/managementReportHandlers');
const { handleGetCommissionReportPdfFeature, handleGetPartnerInvoicePdfFeature, handleGetPartnerInvoicesFeature, handleGetPartnerInvoiceDetailsFeature, handleGetPartnerCommissionFeature, handleGetPartnerCommissionDetailsFeature, handleGetPartnerCommissionReportsFeature, handleGetPartnerCommissionReportDetailsFeature } = require('../features/transactions/partnerInvoicesHandlers');
const { handleGetConflictTypesFeature, handleGetTicketCopyConflictsFeature, handleGetTicketValidationsFeature, handleGetTicketCopyPrintsFeature, handleGetSeopCardErrorsFeature, handleGetSeopOfflineSalesFeature, handleGetTicketStornosFeature, handleGetF2ErrorsFeature, handleResendF2Feature } = require('../features/transactions/ticketControlHandlers');
const { handleValidatedTicketsFeature, handleSearchTicketsFeature, handleCancelTicketsFeature, handleTransferTicketsFeature, handleGetTicketsPdfFeature } = require('../features/transactions/ticketsHandlers');
const { handleGetHarborTaxReportFeature, handleGetHarborTaxReportPdfFeature } = require('../features/transactions/harborTaxReportHandler');
const { handleFinalizeTerminalSaleFeature, handleGetSalesRoutesFeature, handleGetSalesPricesFeature } = require('../features/transactions/terminalSaleHandler');
const { handleCancelSailingFeature, handleRestoreSailingFeature, handleRescheduleSailingFeature, handleSendSailingMessageFeature } = require('../features/transactions/dispatcherHandler');
const { handleGetShiftsFeature } = require('../features/transactions/shiftsHandlers');
const {
    handleGetPaymentOrdersFeature,
    handleGetPaymentOrderFeature,
    handleGetPaymentOrderXmlFeature,
    handleCreatePaymentOrderFeature,
    handleSetPaymentOrderStatusFeature,
    handleAddPaymentOrderItemFeature,
    handleDeletePaymentOrderItemFeature,
} = require('../features/transactions/paymentOrderHandlers');
const {
    handleGetCapacityCategoriesFeature,
    handleAddCapacityCategoryFeature,
    handleUpdateCapacityCategoryFeature,
    handleGetBookingsFeature,
    handleGetTicketTypeMappingsFeature,
    handleAddTicketTypeMappingFeature,
    handleUpdateTicketTypeMappingFeature,
} = require('../features/booking/bookingHandlers');
const {
    handleGetSailingsFeature,
    handleGetSailingDetailsFeature,
    handleStartSailingFeature,
    handleUpdateLegStatusFeature,
    handleCancelHarborArrivalFeature,
    handleChangeBoatFeature,
    handleSailingReportFeature,
} = require('../features/boat/sailingHandlers');
const { handleListVoyagePlansFeature, handleUpsertVoyagePlanFeature, handleSetVoyagePlanActiveFeature } = require('../features/boat/voyagePlanHandlers');
const { handleGetModulesConfigFeature } = require('../features/system/modulesHandler');
const { handleGetDownloadsFeature, handleDownloadFileFeature } = require('../features/system/downloadsHandler');
const { handleListAppVersions, handleSaveAppVersion, handleDeleteAppVersion, handleGetDeviceStates, handleMobileApkUpload, handleMobileApkList, handleMobileApkDelete } = require('../features/system/appVersionsHandlers');
const { handleListWebPageApiKeys, handleCreateWebPageApiKey, handleSaveWebPageApiKey, handleDeleteWebPageApiKey } = require('../features/system/webPageApiKeysHandlers');
const { handleDeskUpdaterUpload, handleDeskUpdaterList, handleDeskUpdaterDelete, handleDeskUpdaterActivate } = require('../features/system/deskUpdaterHandlers');
const { handleGetLoginLogsFeature, handleGetDeviceConnectionsFeature, handleGetAkdLogsFeature, handleGetPartnerApiLogsFeature, handleGetPartnerApiLogFeature, handleGetPartnerApiLimitsFeature, handleGetTerminalLogsFeature, handleGetTerminalLogFeature } = require('../features/system/adminLogsHandlers');
const { handleGetSeopProtokolFeature, handleSetSeopProtokolFeature } = require('../features/system/seopProtokolHandlers');
const router = express.Router();

//BACKOFFICE ROUTES
router
    .route('/backoffice/company')
    .get(handleGetCompanyFeature)
    .patch(handleUpdateCompanyFeature)

router
    .route('/backoffice/business_premises')
    .get(handleGetBusinessPremisesFeature)
    .post(handleAddBusinessPremisesFeature)
    .patch(handleUpdateBusinessPremisesFeature)

router
    .route('/backoffice/billing_devices')
    .get(handleGetBillingDevicesFeature)
    .post(handleAddBillingDevicesFeature)
    .patch(handleUpdateBillingDevicesFeature)

router
    .route('/backoffice/billing_devices/next_tid')
    .get(handleGetNextTidFeature)

router
    .route('/backoffice/billing_devices/next_otp')
    .get(handleGetNextOtpFeature)

router
    .route('/backoffice/channel_settings')
    .get(handleGetChannelSettingsFeature)

router
    .route('/backoffice/channel_settings/:channel')
    .get(handleGetChannelSettingFeature)
    .patch(handleUpsertChannelSettingFeature)

router
    .route('/backoffice/device_models')
    .get(handleGetDeviceModelsFeature)

router
    .route('/backoffice/device_serial_numbers')
    .get(handleGetDeviceSerialNumbersFeature)

router
    .route('/backoffice/payment_methods')
    .get(handleGetPaymentMethodsFeature)
    .post(handleAddPaymentMethodsFeature)
    .patch(handleUpdatePaymentMethodsFeature)

router
    .route('/backoffice/users')
    .get(handleGetUsersFeature)
    .post(handleAddUsersFeature)
    .patch(handleUpdateUsersFeature)

router
    .route('/backoffice/payment_types')
    .get(handleGetPaymentTypesFeature)

router
    .route('/backoffice/partners')
    .get(handleGetPartnersFeature)
    .post(handleAddPartnerFeature)
    .patch(handleUpdatePartnerrFeature)

router
    .route('/backoffice/addressbook')
    .get(handleGetAddressbookFeature)
    .post(handleAddAddressbookFeature)
    .patch(handleUpdateAddressbookFeature)

router
    .route('/backoffice/addressbook/saop_sync')
    .post(handleSyncAddressbookFromSaopFeature)

router
    .route('/backoffice/seyfor_codebook')
    .get(handleGetSeyforCodebookFeature)

router
    .route('/backoffice/sudreg')
    .get(handleGetSudregFeature)

router
    .route('/backoffice/holidays')
    .get(handleGetHolidaysFeature)
    .post(handleAddHolidaysFeature)
    .patch(handleUpdateHolidaysFeature)

// Obavijesti za web stranicu — stoje pod boat modulom, gdje se i uredjuju.
router
    .route('/boat/web_notices')
    .get(handleGetWebNoticesFeature)
    .post(handleAddWebNoticeFeature)
    .patch(handleUpdateWebNoticeFeature)

router
    .route('/backoffice/storno_percentages')
    .get(handleGetStornoPercentagesFeature)
    .post(handleAddStornoPercentageFeature)
    .patch(handleUpdateStornoPercentageFeature)

router
    .route('/backoffice/countries')
    .get(handleGetCountriesFeature)
    .post(handleAddCountryFeature)
    .patch(handleUpdateCountryFeature)

router
    .route('/backoffice/accounts')
    .get(handleGetAccountsFeature)
    .post(handleAddAccountFeature)
    .patch(handleUpdateAccountFeature)

router
    .route('/backoffice/account_mappings')
    .get(handleGetAccountMappingsFeature)
    .post(handleUpsertAccountMappingFeature)

//BOAT ROUTES
router
    .route('/boat/boats')
    .get(handleGetBoatsFeature)
    .post(handleAddBoatsFeature)
    .patch(handleUpdateBoatsFeature)

router
    .route('/boat/harbors')
    .get(handleGetHarborsFeature)
    .post(handleAddHarborFeature)
    .patch(handleUpdateHarborFeature)

router
    .route('/boat/lines')
    .get(handleGetLinesFeature)
    .post(handleAddLinesFeature)
    .patch(handleUpdateLinesFeature)

router
    .route('/boat/regions')
    .get(handleGetRegionsFeature)
    .post(handleAddRegionFeature)
    .patch(handleUpdateRegionFeature)

router
    .route('/boat/tickets_types')
    .get(handleGetTicketTypesFeature)
    .post(handleAddTicketTypesFeature)
    .patch(handleUpdateTicketTypesFeature)

router
    .route('/boat/timetables')
    .get(handleGetTimetablesFeature)
    .post(handleAddTimetablesFeatures)

router
    .route('/boat/timetable_details')
    .post(handleGetTimetableDetailsFeatures)

//FINANCE / TRANSACTIONS ROUTES
router
    .route('/transactions/invoices')
    .get(handleGetInvoicesFeature)

router
    .route('/transactions/invoice_pdf/:invoice_uuid')
    .get(handleGetInvoicePdfFeature)

router
    .route('/transactions/invoice/:invoice_uuid')
    .get(handleGetInvoiceDetailsFeature)

router
    .route('/transactions/email_invoice_tickets')
    .post(handleEmailInvoiceTicketsFeature)

router
    .route('/transactions/invoice_payment_confirm')
    .post(handleConfirmInvoicePaymentFeature)

router
    .route('/transactions/management_report')
    .get(handleGetManagementReportFeature)

router
    .route('/transactions/partner_invoices')
    .get(handleGetPartnerInvoicesFeature)

router
    .route('/transactions/partner_invoice/:partner_invoice_uuid')
    .get(handleGetPartnerInvoiceDetailsFeature)

router
    .route('/transactions/partner_invoice_pdf/:partner_invoice_uuid')
    .get(handleGetPartnerInvoicePdfFeature(false))

router
    .route('/transactions/partner_invoice_details_pdf/:partner_invoice_uuid')
    .get(handleGetPartnerInvoicePdfFeature(true))

router
    .route('/transactions/partner_commission')
    .get(handleGetPartnerCommissionFeature)

router
    .route('/transactions/partner_commission_report_pdf')
    .get(handleGetCommissionReportPdfFeature(false))

router
    .route('/transactions/partner_commission_report_details_pdf')
    .get(handleGetCommissionReportPdfFeature(true))

router
    .route('/transactions/partner_commission_details')
    .get(handleGetPartnerCommissionDetailsFeature)

// Generirani izvjestaji za proviziju — ono sto je nocni prolaz zamrznuo po
// dinamici partnera, za razliku od /partner_commission koji racuna zivu sliku.
router
    .route('/transactions/partner_commission_reports')
    .get(handleGetPartnerCommissionReportsFeature)

router
    .route('/transactions/partner_commission_report/:report_uuid')
    .get(handleGetPartnerCommissionReportDetailsFeature)

// Modul KONTROLA — kontrola kopija karata. Sukobi original/kopija, pokusaji
// validacije i evidentirani ispisi kopija.
// Predlosci PDF karte po kanalu — postavka u boat servisu, katalog u
// transactions servisu; handler ih spaja.
router
    .route('/boat/ticket_templates')
    .get(handleGetTicketTemplatesFeature)
    .post(handleUpsertTicketTemplateFeature)

router
    .route('/boat/ticket_template_preview')
    .get(handleTicketTemplatePreviewFeature)

// SEOP (AKD) administracija — postavke u boat servisu, certifikati i provjera
// veze u akd servisu; handler ih spaja u jedan ekran.
router
    .route('/boat/seop_settings')
    .get(handleGetSeopSettingsFeature)
    .post(handleUpdateSeopSettingsFeature)

router
    .route('/boat/seop_cert')
    .post(handleUploadSeopCertFeature)

router
    .route('/boat/seop_test')
    .post(handleSeopTestFeature)

// Popusti po pravu — postotak koji blagajna i mobilna primjenjuju kad SEOP nije
// dostupan. Katalog prava dolazi iz akd servisa, upisani postotci iz boat.
router
    .route('/boat/seop_right_discounts')
    .get(handleGetSeopRightDiscountsFeature)
    .post(handleUpdateSeopRightDiscountsFeature)

router
    .route('/boat/mosi_settings')
    .get(handleGetMosiSettingsFeature)
    .post(handleUpdateMosiSettingsFeature)

router
    .route('/boat/mosi_cert')
    .post(handleUploadMosiCertFeature)

router
    .route('/boat/mosi_test')
    .post(handleMosiTestFeature)

router
    .route('/transactions/ticket_conflict_types')
    .get(handleGetConflictTypesFeature)

router
    .route('/transactions/ticket_copy_conflicts')
    .get(handleGetTicketCopyConflictsFeature)

router
    .route('/transactions/ticket_validations')
    .get(handleGetTicketValidationsFeature)

router
    .route('/transactions/seop_card_errors')
    .get(handleGetSeopCardErrorsFeature)

// Neuspjela F2 (YesCor) slanja — Kontrola → F2 greske.
router
    .route('/transactions/f2_errors')
    .get(handleGetF2ErrorsFeature)

router
    .route('/transactions/f2_resend')
    .post(handleResendF2Feature)

// Povlastene karte prodane bez provjere u SEOP-u (offline prodaja).
router
    .route('/transactions/seop_offline_sales')
    .get(handleGetSeopOfflineSalesFeature)

// Storna karata (i odbijeni pokušaji storna validiranih) — Kontrola → Storniranje.
router
    .route('/transactions/ticket_stornos')
    .get(handleGetTicketStornosFeature)

router
    .route('/transactions/ticket_copy_prints')
    .get(handleGetTicketCopyPrintsFeature)

router
    .route('/transactions/tickets_search')
    .get(handleSearchTicketsFeature)

router
    .route('/transactions/validated_tickets')
    .get(handleValidatedTicketsFeature)

router
    .route('/transactions/tickets_pdf/:order_uuid')
    .get(handleGetTicketsPdfFeature)

router
    .route('/transactions/cancel_tickets')
    .post(handleCancelTicketsFeature)

router
    .route('/transactions/transfer_tickets')
    .post(handleTransferTicketsFeature)

router
    .route('/transactions/shifts')
    .get(handleGetShiftsFeature)

// Platni nalozi — povrati kupcu (SEPA i kartičarske kuće)
router
    .route('/transactions/payment_orders')
    .get(handleGetPaymentOrdersFeature)
    .post(handleCreatePaymentOrderFeature)

router
    .route('/transactions/payment_order/:payment_order_uuid')
    .get(handleGetPaymentOrderFeature)

router
    .route('/transactions/payment_order_xml/:payment_order_uuid')
    .get(handleGetPaymentOrderXmlFeature)

router
    .route('/transactions/payment_order_status')
    .post(handleSetPaymentOrderStatusFeature)

router
    .route('/transactions/payment_order_items')
    .post(handleAddPaymentOrderItemFeature)

router
    .route('/transactions/payment_order_item_delete')
    .post(handleDeletePaymentOrderItemFeature)

router
    .route('/transactions/harbor_tax_report')
    .get(handleGetHarborTaxReportFeature)

router
    .route('/transactions/harbor_tax_report_pdf')
    .get(handleGetHarborTaxReportPdfFeature)

router
    .route('/transactions/daily_realization')
    .get(handleGetDailyRealizationFeature)

router
    .route('/transactions/daily_realization/send_to_erp')
    .post(handleSendDailyRealizationToErpFeature)

router
    .route('/transactions/daily_realization_demo')
    .get(handleGetDailyRealizationDemoFeature)

router
    .route('/transactions/daily_realization_demo/send_to_erp')
    .post(handleSendDailyRealizationDemoToErpFeature)

router
    .route('/transactions/finalize_terminal_sale')
    .post(handleFinalizeTerminalSaleFeature)

router
    .route('/sales/routes')
    .get(handleGetSalesRoutesFeature)

router
    .route('/sales/prices')
    .get(handleGetSalesPricesFeature)

router
    .route('/dispatcher/change_boat')
    .post(handleChangeBoatFeature)

router
    .route('/dispatcher/cancel_sailing')
    .post(handleCancelSailingFeature)

router
    .route('/dispatcher/restore_sailing')
    .post(handleRestoreSailingFeature)

router
    .route('/dispatcher/reschedule_sailing')
    .post(handleRescheduleSailingFeature)

router
    .route('/dispatcher/send_sailing_message')
    .post(handleSendSailingMessageFeature)

router
    .route('/booking/capacity_categories')
    .get(handleGetCapacityCategoriesFeature)
    .post(handleAddCapacityCategoryFeature)
    .patch(handleUpdateCapacityCategoryFeature)

router
    .route('/booking/ticket_type_mappings')
    .get(handleGetTicketTypeMappingsFeature)
    .post(handleAddTicketTypeMappingFeature)
    .patch(handleUpdateTicketTypeMappingFeature)

router
    .route('/booking/bookings')
    .get(handleGetBookingsFeature)

//SAILING (Kapetan)
// Financije — izvještaj plovidbi (brojke Kapetan modula za razdoblje i brod).
router
    .route('/transactions/sailing_report')
    .get(handleSailingReportFeature)

// Planiranje plovidbe (kapetan, posada, brod u razdoblju).
router
    .route('/planning/voyage_plans')
    .get(handleListVoyagePlansFeature)
    .post(handleUpsertVoyagePlanFeature)

router
    .route('/planning/voyage_plan_active/:uuid')
    .post(handleSetVoyagePlanActiveFeature)

router
    .route('/sailing/sailings')
    .get(handleGetSailingsFeature)

router
    .route('/sailing/sailings/:uuid')
    .get(handleGetSailingDetailsFeature)

router
    .route('/sailing/start')
    .post(handleStartSailingFeature)

router
    .route('/sailing/update_leg')
    .post(handleUpdateLegStatusFeature)

router
    .route('/sailing/cancel_arrival')
    .post(handleCancelHarborArrivalFeature)

//SYSTEM
router
    .route('/system/modules')
    .get(handleGetModulesConfigFeature)

//PREUZIMANJA
router
    .route('/downloads/list')
    .get(handleGetDownloadsFeature)

router
    .route('/downloads/file/:file')
    .get(handleDownloadFileFeature)

//OBJAVA VERZIJE DESK APP (auto-update feed) — samo nfilipec (provjera u handleru)
router
    .route('/desk_updater/upload')
    .post(handleDeskUpdaterUpload)

router
    .route('/desk_updater/list')
    .get(handleDeskUpdaterList)

router
    .route('/desk_updater/delete')
    .post(handleDeskUpdaterDelete)

router
    .route('/desk_updater/activate')
    .post(handleDeskUpdaterActivate)

//ADMIN LOGOVI — samo nfilipec (provjera u handleru). POST (ne GET) da kroz
//gateway sigurno stigne header s korisnikom.
router
    .route('/admin/login_logs')
    .post(handleGetLoginLogsFeature)

router
    .route('/admin/device_connections')
    .post(handleGetDeviceConnectionsFeature)

// Sistem → Uređaji i verzije: zadnje stanje po uređaju (samo admin).
router
    .route('/admin/device_states')
    .post(handleGetDeviceStates)

// Sistem → Verzije aplikacija: pravila nadogradnje + APK feed (samo admin).
router
    .route('/admin/app_versions')
    .post(handleListAppVersions)

router
    .route('/admin/app_versions/save')
    .post(handleSaveAppVersion)

router
    .route('/admin/app_versions/delete')
    .post(handleDeleteAppVersion)

// Sistem → Web Page API: ključevi javne web stranice (samo admin).
router
    .route('/admin/web_page_api_keys')
    .post(handleListWebPageApiKeys)

router
    .route('/admin/web_page_api_keys/create')
    .post(handleCreateWebPageApiKey)

router
    .route('/admin/web_page_api_keys/save')
    .post(handleSaveWebPageApiKey)

router
    .route('/admin/web_page_api_keys/delete')
    .post(handleDeleteWebPageApiKey)

// Sistem → Tipovi plaćanja (samo admin).
router
    .route('/admin/payment_types')
    .post(handleListPaymentTypesAdmin)

router
    .route('/admin/payment_types/save')
    .post(handleSavePaymentType)

router
    .route('/admin/payment_types/delete')
    .post(handleDeletePaymentType)

// Sistem → Serijski brojevi (samo admin).
router
    .route('/admin/device_serial_numbers')
    .post(handleListDeviceSerialNumbersAdmin)

router
    .route('/admin/device_serial_numbers/save')
    .post(handleSaveDeviceSerialNumber)

router
    .route('/admin/device_serial_numbers/delete')
    .post(handleDeleteDeviceSerialNumber)

router
    .route('/admin/mobile_apk/upload')
    .post(handleMobileApkUpload)

router
    .route('/admin/mobile_apk/list')
    .post(handleMobileApkList)

router
    .route('/admin/mobile_apk/delete')
    .post(handleMobileApkDelete)

router
    .route('/admin/akd_logs')
    .post(handleGetAkdLogsFeature)

// Log spajanja partnera preko API-ja (samo admin).
router
    .route('/admin/partner_api_logs')
    .post(handleGetPartnerApiLogsFeature)

router
    .route('/admin/partner_api_log')
    .post(handleGetPartnerApiLogFeature)

// Adrese koje su prešle dopuštene okvire pozivanja API-ja (samo admin).
router
    .route('/admin/partner_api_limits')
    .post(handleGetPartnerApiLimitsFeature)

// Log komunikacije uređaja — desk i mobilna (samo admin).
router
    .route('/admin/terminal_logs')
    .post(handleGetTerminalLogsFeature)

router
    .route('/admin/terminal_log')
    .post(handleGetTerminalLogFeature)

// Izbor SEOP servisa — novi REST / stari SOAP (samo admin).
router
    .route('/admin/seop_protokol')
    .post(handleGetSeopProtokolFeature)

router
    .route('/admin/seop_protokol/set')
    .post(handleSetSeopProtokolFeature)

module.exports = router
