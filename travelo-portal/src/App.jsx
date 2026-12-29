import { CssBaseline, Stack } from '@mui/material';
import LoginPage from './features/auth/Login';
import { Navigate, Route, Routes } from 'react-router-dom';
import Layout from './features/auth/Layout';
import RequireAuth from './features/auth/RequireAuth';
import RequireModule from './features/auth/RequireModule';
import ModuleSelectorPage from './features/modules/ModulesSelector';
import AppLayout from './layout/AppLayout';
import BackofficePage from './features/backoffice/BackofficePage';
import CompanyPage from './features/backoffice/pages/company/CompanyPage';
import BusinessPremisesPage from './features/backoffice/pages/business_premises/BusinessPremisesPage';
import { LoadingOverlay } from './features/loading/LoadingView';
import PaymentMethodsPage from './features/backoffice/pages/payment_methods/PaymentMethodsPage';
import UsersPage from './features/backoffice/pages/users/UsersPage';
import BillingDevicesPage from './features/backoffice/pages/billing_devices/BillingDevicesPage';
import BoatPage from './features/boat/BoatPage';
import LinesPage from './features/boat/pages/lines/LinesPage';
import TimetablesPage from './features/boat/pages/timetables/Timetables';
import BoatsPage from './features/boat/pages/boats/BoatsPage';
import HarborsPage from './features/boat/pages/harbors/HarborsPage';
import TicketsTypesPage from './features/boat/pages/ticketTypes/TicketsTypesPage';
import PartnersPage from './features/backoffice/pages/partners/PartnersPage';
import AddressbookPage from './features/backoffice/pages/addressbook/AddressbookPage';
import HolidaysPage from './features/backoffice/pages/holidays/HolidaysPage';
import WebNoticesPage from './features/boat/pages/notices/WebNoticesPage';
import StornoPercentagesPage from './features/backoffice/pages/storno_percentages/StornoPercentagesPage';
import InvoicesPage from './features/finance/pages/invoices/InvoicesPage';
import FinanceInvoicesPage from './features/finance/FinanceInvoicesPage';
import FinancePage from './features/finance/FinancePage';
import PartnerInvoicesPage from './features/finance/pages/partner_invoices/PartnerInvoicesPage';
import PartnerCommissionPage from './features/finance/pages/partner_commission/PartnerCommissionPage';
import CountriesPage from './features/backoffice/pages/countries/CountriesPage';
import TicketsOverviewPage from './features/finance/pages/tickets/TicketsOverviewPage';
import ValidatedTicketsPage from './features/finance/pages/validated_tickets/ValidatedTicketsPage';
import HarborTaxReportPage from './features/finance/pages/harbor_tax/HarborTaxReportPage';
import SailingReportPage from './features/finance/pages/sailing_report/SailingReportPage';
import ShiftsPage from './features/finance/pages/shifts/ShiftsPage';
import AccountsPage from './features/finance/pages/accounts/AccountsPage';
import PaymentOrdersPage from './features/finance/pages/payment_orders/PaymentOrdersPage';
import WebSalesSettingsPage from './features/backoffice/pages/channel_settings/WebSalesSettingsPage';
import PartnerSalesSettingsPage from './features/backoffice/pages/channel_settings/PartnerSalesSettingsPage';
import ReportsPage from './features/finance/pages/reports/ReportsPage';
import DailyRealizationPage from './features/finance/pages/reports/DailyRealizationPage';
import ManagementPage from './features/management/ManagementPage';
import MonthlySalesReportPage from './features/management/pages/monthly_sales/MonthlySalesReportPage';
import MonthlyPurchasesReportPage from './features/management/pages/monthly_purchases/MonthlyPurchasesReportPage';
import RegionsPage from './features/boat/pages/regions/RegionsPage';
import SalesPage from './features/sales/SalesPage';
import DispatcherPage from './features/dispatcher/DispatcherPage';
import SailingPage from './features/sailing/SailingPage';
import VoyagePlansPage from './features/voyage_plans/VoyagePlansPage';
import DownloadsPage from './features/downloads/DownloadsPage';
import DeskUpdaterPage from './features/desk_updater/DeskUpdaterPage';
import AdminPage from './features/admin/AdminPage';
import LoginLogsPage from './features/admin/LoginLogsPage';
import AkdLogsPage from './features/admin/AkdLogsPage';
import SeopProtokolPage from './features/admin/SeopProtokolPage';
import AppVersionsPage from './features/admin/AppVersionsPage';
import WebPageApiKeysPage from './features/admin/WebPageApiKeysPage';
import PaymentTypesPage from './features/admin/PaymentTypesPage';
import DeviceSerialNumbersPage from './features/admin/DeviceSerialNumbersPage';
import PartnerApiLogsPage from './features/admin/PartnerApiLogsPage';
import PartnerApiLimitsPage from './features/admin/PartnerApiLimitsPage';
import TerminalLogsPage from './features/admin/TerminalLogsPage';
import DevicesPage from './features/admin/DevicesPage';
import TicketTemplatesPage from './features/boat/pages/ticket_templates/TicketTemplatesPage';
import SeopPage from './features/boat/pages/seop/SeopPage';
import KontrolaPage from './features/kontrola/KontrolaPage';
import StanjePage from './features/stanje/StanjePage';
import TicketCopyControlPage from './features/kontrola/pages/copy_control/TicketCopyControlPage';
import SeopCardErrorsPage from './features/kontrola/pages/seop_card_errors/SeopCardErrorsPage';
import F2ErrorsPage from './features/kontrola/pages/f2_errors/F2ErrorsPage';
import SeopOfflineSalesPage from './features/kontrola/pages/seop_offline_sales/SeopOfflineSalesPage';
import TicketStornosPage from './features/kontrola/pages/ticket_stornos/TicketStornosPage';


function App() {


  return (
    <>
     <CssBaseline />
     <LoadingOverlay/>
      <Stack>
        <Routes>
          <Route path="/" element={<Layout />}>
            <Route index element={<LoginPage />} />
            <Route path="login" element={<LoginPage />} />

            <Route element={<RequireAuth />}>
              <Route element={<AppLayout />}>
                <Route path='home' element={<ModuleSelectorPage/>}></Route>
                {/* Sve ostale stranice: samo uz pravo na modul (RequireModule). */}
                <Route element={<RequireModule />}>
                <Route path='backoffice' element={<BackofficePage/>}></Route>
                <Route path='backoffice/company' element={<CompanyPage/>}></Route>
                <Route path='backoffice/business_premises' element={<BusinessPremisesPage/>}></Route>
                <Route path='backoffice/billing_devices' element={<BillingDevicesPage/>}></Route>
                <Route path='backoffice/users' element={<UsersPage/>}></Route>
                <Route path='backoffice/payment_methods' element={<PaymentMethodsPage/>}></Route>
                <Route path='backoffice/partners' element={<PartnersPage/>}></Route>
                <Route path='backoffice/addressbook' element={<AddressbookPage/>}></Route>
                <Route path='boat/notices' element={<WebNoticesPage/>}></Route>
                <Route path='backoffice/holidays' element={<HolidaysPage/>}></Route>
                <Route path='backoffice/storno_percentages' element={<StornoPercentagesPage/>}></Route>
                <Route path='backoffice/countries' element={<CountriesPage/>}></Route>
                <Route path='backoffice/web_sales_settings' element={<WebSalesSettingsPage/>}></Route>
                <Route path='backoffice/partner_sales_settings' element={<PartnerSalesSettingsPage/>}></Route>
                <Route path='boat' element={<BoatPage/>}></Route>
                <Route path='boat/harbors' element={<HarborsPage/>}></Route>
                <Route path='boat/lines' element={<LinesPage/>}></Route>
                <Route path='boat/boats' element={<BoatsPage/>}></Route>
                <Route path='boat/tickets_types' element={<TicketsTypesPage/>}></Route>
                <Route path='boat/timetables' element={<TimetablesPage/>}></Route>
                <Route path='boat/regions' element={<RegionsPage/>}></Route>
                <Route path='boat/ticket_templates' element={<TicketTemplatesPage/>}></Route>
                <Route path='boat/seop' element={<SeopPage/>}></Route>
                <Route path='finance' element={<FinancePage/>}></Route>
                <Route path='finance/invoices' element={<FinanceInvoicesPage/>}></Route>
                <Route path='finance/partner_invoices' element={<PartnerInvoicesPage/>}></Route>
                <Route path='finance/partner_commission' element={<PartnerCommissionPage/>}></Route>
                <Route path='finance/tickets' element={<TicketsOverviewPage/>}></Route>
                <Route path='finance/validated_tickets' element={<ValidatedTicketsPage/>}></Route>
                <Route path='finance/harbor_tax_report' element={<HarborTaxReportPage/>}></Route>
                <Route path='finance/sailing_report' element={<SailingReportPage/>}></Route>
                <Route path='finance/shifts' element={<ShiftsPage/>}></Route>
                <Route path='finance/accounts' element={<AccountsPage/>}></Route>
                <Route path='finance/payment_orders' element={<PaymentOrdersPage/>}></Route>
                <Route path='finance/reports' element={<ReportsPage/>}></Route>
                <Route path='finance/reports/daily_realization' element={<DailyRealizationPage/>}></Route>
                <Route path='finance/reports/daily_realization_demo' element={<DailyRealizationPage demo/>}></Route>
                <Route path='management' element={<ManagementPage/>}></Route>
                <Route path='management/monthly_sales_report' element={<MonthlySalesReportPage/>}></Route>
                <Route path='management/monthly_purchases_report' element={<MonthlyPurchasesReportPage/>}></Route>
                <Route path='sales' element={<SalesPage/>}></Route>
                <Route path='dispatcher' element={<DispatcherPage/>}></Route>
                <Route path='sailing' element={<SailingPage/>}></Route>
                <Route path='voyage_plans' element={<VoyagePlansPage/>}></Route>
                <Route path='dispatcher/notices' element={<WebNoticesPage source="DISP"/>}></Route>
                <Route path='sailing/notices' element={<WebNoticesPage source="KAPETAN"/>}></Route>
                <Route path='downloads' element={<DownloadsPage/>}></Route>
                <Route path='desk_updater' element={<DeskUpdaterPage/>}></Route>
                <Route path='admin' element={<AdminPage/>}></Route>
                <Route path='admin/login_logs' element={<LoginLogsPage/>}></Route>
                <Route path='admin/akd_logs' element={<AkdLogsPage/>}></Route>
                <Route path='admin/api_logs' element={<PartnerApiLogsPage/>}></Route>
                <Route path='admin/api_limits' element={<PartnerApiLimitsPage/>}></Route>
                <Route path='admin/terminal_logs' element={<TerminalLogsPage/>}></Route>
                <Route path='admin/devices' element={<DevicesPage/>}></Route>
                <Route path='admin/app_versions' element={<AppVersionsPage/>}></Route>
                <Route path='admin/web_page_api' element={<WebPageApiKeysPage/>}></Route>
                <Route path='admin/payment_types' element={<PaymentTypesPage/>}></Route>
                <Route path='admin/device_serial_numbers' element={<DeviceSerialNumbersPage/>}></Route>
                <Route path='admin/seop_protokol' element={<SeopProtokolPage/>}></Route>
                <Route path='provjera_stanja' element={<StanjePage/>}></Route>
                <Route path='kontrola' element={<KontrolaPage/>}></Route>
                <Route path='kontrola/kopije_karata' element={<TicketCopyControlPage/>}></Route>
                <Route path='kontrola/greske_povlastenih' element={<SeopCardErrorsPage/>}></Route>
                <Route path='kontrola/f2_greske' element={<F2ErrorsPage/>}></Route>
                <Route path='kontrola/offline_prodaja' element={<SeopOfflineSalesPage/>}></Route>
                <Route path='kontrola/storniranje' element={<TicketStornosPage/>}></Route>
                </Route>
              </Route>
            </Route>
          </Route>
        </Routes>
      </Stack>
    </>
  );
}

export default App
