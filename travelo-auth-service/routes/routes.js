const express = require('express');
const rateLimit = require('express-rate-limit');
const { webPortalLoginController } = require('../controllers/webPortalControllers/webPortalLoginController');
const { checkWebPortalLoginController, checkMeController } = require('../controllers/webPortalControllers/checkWebPortalLoginController');
const { changePasswordController } = require('../controllers/webPortalControllers/changePasswordController');
const { terminalLoginController } = require('../controllers/terminalsControllers/terminalLoginController');
const { checkTerminalLoginController } = require('../controllers/terminalsControllers/checkTerminalLoginController');
const { terminalCheckPairingController } = require('../controllers/terminalsControllers/terminalCheckPairingController');
const { terminalRefreshController } = require('../controllers/terminalsControllers/terminalRefreshController');
const {
    partnerPortalLoginController,
    partnerCheckLoginController,
    partnerMeController,
    partnerLogoutController,
} = require('../controllers/partnerPortalControllers/partnerPortalLoginController');
const { apiPartnerLoginController } = require('../controllers/apiPartnerControllers/apiPartnerLoginController');
const {
    getLoginLogsController,
    getDeviceConnectionsController,
    terminalReportController,
} = require('../controllers/adminControllers/adminLogsController');
const { createPartnerApiLogController, getPartnerApiLogsController, getPartnerApiLogController, getPartnerApiLimitsController } = require('../controllers/adminControllers/partnerApiLogsController');
const { listAppVersionsController, saveAppVersionController, deleteAppVersionController, getDeviceStatesController } = require('../controllers/adminControllers/appVersionsController');
const { listWebPageApiKeysController, createWebPageApiKeyController, saveWebPageApiKeyController, deleteWebPageApiKeyController, activeWebPageApiKeysController, usageWebPageApiKeysController } = require('../controllers/adminControllers/webPageApiKeysController');
const { createTerminalLogController, getTerminalLogsController, getTerminalLogController } = require('../controllers/adminControllers/terminalLogsController');
const router = express.Router();

// Per-IP brute-force defense for all login endpoints.
const loginLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many login attempts. Try again in a minute." },
});

// Light limiter for the "check session" endpoints (clients poll these).
const checkLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 120,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many requests. Try again in a minute." },
});

//WEB ADMIN LOGIN

router
    .route('/login/me')
    .get(checkLimiter, checkMeController)

router
    .route('/login/webPortalLogin')
    .post(loginLimiter, webPortalLoginController)

router
    .route('/login/webPortalCheckLogin')
    .post(checkLimiter, checkWebPortalLoginController)

router
    .route('/login/changePassword')
    .post(loginLimiter, changePasswordController)

//TERMINALS LOGIN

router
    .route('/login/terminalLogin')
    .post(loginLimiter, terminalLoginController)

router
    .route('/login/terminalCheckPairing')
    .post(loginLimiter, terminalCheckPairingController)

router
    .route('/login/terminalCheckLogin')
    .post(checkLimiter, checkTerminalLoginController)

// Tiha obnova access tokena preko refresh tokena (klizni, server-side store).
router
    .route('/login/terminalRefresh')
    .post(loginLimiter, terminalRefreshController)

//PARTNER WEB LOGIN

router
    .route('/login/partnerLogin')
    .post(loginLimiter, partnerPortalLoginController)

router
    .route('/login/partnerCheckLogin')
    .post(checkLimiter, partnerCheckLoginController)

router
    .route('/login/partnerMe')
    .get(checkLimiter, partnerMeController)

router
    .route('/login/partnerLogout')
    .post(partnerLogoutController)

//API PARTNER LOGIN

router
    .route('/login/apiPartnerLogin')
    .post(loginLimiter, apiPartnerLoginController)

// UREĐAJ heartbeat — desk/mobile javi TID + verziju pri pokretanju (kroz gateway
// /terminal_auth/login/terminalReport). Upsert "zadnje stanje po uređaju".
router
    .route('/login/terminalReport')
    .post(checkLimiter, terminalReportController)

// ADMIN read — zove web_portal-service (BFF) izravno (server-to-server), a on
// pristup ograničava na korisnika nfilipec.
router
    .route('/admin/login_logs')
    .get(getLoginLogsController)

router
    .route('/admin/device_connections')
    .get(getDeviceConnectionsController)

// Zadnje stanje po uređaju (SN, zadnje spajanje, promjena verzije, pravilo).
router
    .route('/admin/device_states')
    .get(getDeviceStatesController)

// Verzije aplikacija (Sistem → Verzije aplikacija) — zove samo BFF.
router
    .route('/admin/app_versions')
    .get(listAppVersionsController)
    .post(saveAppVersionController)

router
    .route('/admin/app_versions/delete')
    .post(deleteAppVersionController)

// Ključevi Web Page API-ja (Sistem → Web Page API) — admin zove samo BFF.
router
    .route('/admin/web_page_api_keys')
    .get(listWebPageApiKeysController)

router
    .route('/admin/web_page_api_keys/create')
    .post(createWebPageApiKeyController)

router
    .route('/admin/web_page_api_keys/save')
    .post(saveWebPageApiKeyController)

router
    .route('/admin/web_page_api_keys/delete')
    .post(deleteWebPageApiKeyController)

// web-sales: aktivni ključevi (samo hash + origini) i zbroj poziva.
router
    .route('/internal/web_page_api_keys')
    .get(activeWebPageApiKeysController)

router
    .route('/internal/web_page_api_keys/usage')
    .post(usageWebPageApiKeysController)

// Log spajanja partnera preko API-ja: upis šalje channel-api (server-to-server),
// čita BFF (samo admin).
router
    .route('/admin/partner_api_logs')
    .get(getPartnerApiLogsController)
    .post(createPartnerApiLogController)

// Adrese koje su prešle dopuštene okvire pozivanja (rate limit).
router
    .route('/admin/partner_api_limits')
    .get(getPartnerApiLimitsController)

router
    .route('/admin/partner_api_logs/:id')
    .get(getPartnerApiLogController)

// Log komunikacije uređaja (desk, mobilna): upis šalje gateway
// (server-to-server), čita BFF (samo admin).
router
    .route('/admin/terminal_logs')
    .get(getTerminalLogsController)
    .post(createTerminalLogController)

router
    .route('/admin/terminal_logs/:id')
    .get(getTerminalLogController)

module.exports = router