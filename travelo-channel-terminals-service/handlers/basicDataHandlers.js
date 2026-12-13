const { getCompanyController, getBusinessPremisesController, getBillingDevicesController, getUsersController, getPaymentMethodsController, getStornoPercentagesController } = require("../controllers/coreServiceControllers/backofficeServiceControllers")
const { lanSyncKljuc } = require("./lanSyncKey");
const { getSeopRightDiscountsController } = require("../controllers/coreServiceControllers/akdServiceControllers")
const { getTicketTypeExtrasController } = require("../controllers/coreServiceControllers/boatServiceControllers")
const { getIntegrationsConfigData } = require("../controllers/configServices/configSyncController")

// Kratka memorija sifarnika. Osnovni podaci se slazu iz sest odvojenih poziva
// na backoffice, a mijenjaju se rijetko — tvrtka, prodajna mjesta, uredaji,
// operateri, sredstva placanja i postotci storna. Terminal ih trazi pri svakoj
// prijavi i svakom osvjezavanju, pa se slozeni sifarnik drzi minutu.
const MEMORIJA_MS = 60 * 1000;
let sifarnik = null;

const dohvatiSifarnik = async () => {
    if (sifarnik && (Date.now() - sifarnik.kad) < MEMORIJA_MS) return sifarnik.podaci;
    // Pozivi idu usporedno: dosad su isli jedan za drugim, pa se cekanje
    // zbrajalo — sest odlazaka na bazu u Amsterdamu umjesto najduzeg od njih.
    const [companyData, businessPremisesData, billingDevicesData, usersData, paymentsData, stornoPercentagesData, seopRightDiscounts, ticketTypeExtras] =
        await Promise.all([
            getCompanyController(),
            getBusinessPremisesController(),
            getBillingDevicesController(),
            getUsersController(),
            getPaymentMethodsController(),
            getStornoPercentagesController(),
            // Popusti po pravu (akd servis) — uredaj ih treba offline, kad SEOP
            // nema tko pitati. Vlastiti try/catch je u kontroleru, pa neuspjeh
            // ovdje ne rusi cijeli sifarnik.
            getSeopRightDiscountsController(),
            // Dodatne karte po vrsti karte (boat servis); prazno je valjan odgovor.
            getTicketTypeExtrasController(),
        ]);
    const podaci = { companyData, businessPremisesData, billingDevicesData, usersData, paymentsData, stornoPercentagesData, seopRightDiscounts, ticketTypeExtras };
    // Nepotpun sifarnik se NE pamti. Kontroleri backofficea greske gutaju i
    // vracaju undefined, pa je dosad jedan ispad backofficea zavrsio u memoriji
    // kao valjan podatak — svaki zahtjev sljedecu minutu padao je na istom
    // mjestu, i nakon sto se backoffice vratio. Bolje je pokusati ponovno na
    // sljedecem osvjezavanju nego minutu odbijati sve uredaje.
    //
    // Postotci storna i popusti po pravu nisu u provjeri: za njih je prazno
    // valjan odgovor i uredaj s njima zna sto ce (zadrzi zadnje odnosno ne
    // primjenjuje popust).
    const manjka = [
        companyData?.data?.company ? null : 'tvrtka',
        Array.isArray(businessPremisesData?.data?.business_premises) ? null : 'prodajna mjesta',
        Array.isArray(billingDevicesData?.data?.billing_devices) ? null : 'naplatni uredaji',
        Array.isArray(usersData?.data?.users) ? null : 'operateri',
        Array.isArray(paymentsData?.data?.payment_methods) ? null : 'sredstva placanja',
    ].filter(Boolean);
    if (manjka.length) {
        throw new Error(`osnovni podaci nisu stigli u cijelosti: ${manjka.join(', ')}`);
    }
    sifarnik = { kad: Date.now(), podaci };
    return podaci;
};

const getTerminalBasicDataHandler = async(data)=>{
    try {
        const { companyData, businessPremisesData, billingDevicesData, usersData, paymentsData, stornoPercentagesData, seopRightDiscounts, ticketTypeExtras } =
            await dohvatiSifarnik()
        const terminalUuid = data?.header?.data?.t
        if (!terminalUuid) {
            throw new Error('zahtjev ne nosi naplatni uređaj (token nije valjan)')
        }
        const terminaData = billingDevicesData.data.billing_devices.find((terminal)=> terminal.uuid === terminalUuid && terminal.is_active)
        if (!terminaData) {
            throw new Error(`naplatni uređaj ${terminalUuid} nije nađen ili nije aktivan`)
        }
        if(terminaData){
            let usersForTerminal = []
            let paymentsForTerminal = []
            for(const user of terminaData.permissions){
                const userData = usersData.data.users.find((us)=>us.uuid === user.uuid)
                const newUser = {
                    id:userData.id,
                    user_uuid:userData.uuid,
                    user_name:userData.name,
                    user_surname:userData.surname,
                    user_username:userData.username,
                    user_password:userData.password,
                    user_code:userData.code,
                    user_mark:userData.mark,
                    user_legal_id:userData.legal_id, // OIB operatera za F2
                }

                usersForTerminal = [...usersForTerminal, newUser]
            }
            for(const payment of terminaData.payment){
                const paymentData = paymentsData.data.payment_methods.find((pay)=>pay.uuid === payment.uuid)
                paymentsForTerminal = [...paymentsForTerminal,paymentData]
            }
            const businessPremiseDataForTerminal =  businessPremisesData.data.business_premises.find((bp)=>bp.uuid === terminaData.business_premise_uuid)
            const basicData = {
                basic_data_uuid:data.header.data.t,
                client_name:companyData.data.company.name || '',
                client_address:companyData.data.company.address || '',
                client_postal_code:companyData.data.company.postal_code || '',
                client_town:companyData.data.company.town || '',
                client_country:'Hrvatska',
                client_legal_id:companyData.data.company.legal_id || '',
                client_vat_id:companyData.data.company.vat_id || '',
                client_email:'',
                business_premise_uuid:businessPremiseDataForTerminal.uuid || '',
                business_premise_name:businessPremiseDataForTerminal.name || '',
                business_premise_fiscal_mark:businessPremiseDataForTerminal.fiskal_mark || '',
                business_premise_address:businessPremiseDataForTerminal.address || '',
                business_premise_town:businessPremiseDataForTerminal.town || '',
                business_premise_country:businessPremiseDataForTerminal.country || '',
                business_premise_description:businessPremiseDataForTerminal.description || '',
                business_premise_working_time:businessPremiseDataForTerminal.working_time || '',
                // Vlasnistvo prodajnog mjesta. Terminal partnera prodaje u nase
                // ime, ali ne plovi — pa mu izbornik ne govori o plovidbi.
                business_premise_own:businessPremiseDataForTerminal.bp_own || '',
                business_premise_partner_name:businessPremiseDataForTerminal.partner_name || '',
                billing_device_uuid:terminaData.uuid || '',
                // Ključ za potpis poruka između skenera u lokalnoj mreži.
                lan_sync_key: lanSyncKljuc(companyData.data.company.legal_id || companyData.data.company.vat_id || ''),
                billing_device_fiscal_mark:terminaData.fiscal_mark || '',
                billing_device_name:terminaData.name || '',
                billing_device_description:terminaData.description || '',
                billing_device_header:terminaData.header || '',
                // Napomene s naplatnog uređaja — ispisuju se na dnu računa
                // odnosno karte na blagajni i mobilnoj.
                billing_device_footer:terminaData.footer || '',
                billing_device_ticket_footer:terminaData.ticket_footer || '',
                // Logo u vrhu ispisa, PNG u base64. Odvojeno za racun i kartu —
                // to nisu isti dokumenti. Prazno kad prekidac nije ukljucen, da
                // uredaj ne nosi sliku koju ionako nece ispisati.
                billing_device_invoice_logo: terminaData.print_invoice_logo ? (terminaData.invoice_logo || '') : '',
                billing_device_ticket_logo: terminaData.print_ticket_logo ? (terminaData.ticket_logo || '') : '',
                billing_device_auto_validate:terminaData.auto_validate || '',
                // Smije li se na uredaju prodavati za buduce datume. Bez toga
                // mobilna ne bi znala smije li ponuditi odabir dana polaska.
                billing_device_future_sale:!!terminaData.future_sale,
                // Smije li se na uredaju validirati. Mobilna po tome odlucuje
                // hoce li uopce prikazati prebacivanje Prodaja/Validacija.
                billing_device_can_validate:terminaData.can_validate !== false,
                // Uredaj na vratima koji samo ocitava karte: bez prodaje, bez
                // smjene, bez racuna. Mobilna po tome slaze cijeli izbornik.
                billing_device_validator_only:terminaData.validator_only === true
            }
            // 7pay (kartično placanje na mobilnom terminalu) — kredencijali dolaze
            // iz control-servisa, terminal ih ne drzi trajno. Salju se samo ako su
            // popunjeni, da uredaj ne dobije poluprazan config.
            const sevenPayConfig = getIntegrationsConfigData()?.sevenpay
            // Bez ovoga se ne vidi zasto uredaj javlja "nedostaje 7pay konfiguracija":
            // razlika je izmedu praznog integrations configa (terminals se digao
            // prije control-servisa) i nepopunjenih kredencijala.
            console.log('[7pay] integrations config ucitan:', !!getIntegrationsConfigData(),
                '| sevenpay sekcija:', !!sevenPayConfig,
                '| api_key postavljen:', !!sevenPayConfig?.api_key)
            const payment7pay = sevenPayConfig?.api_key ? {
                package_name: sevenPayConfig.package_name || 'com.sevenpay.tnp_test',
                api_key: sevenPayConfig.api_key,
                email: sevenPayConfig.email,
                password: sevenPayConfig.password,
                partner_id: sevenPayConfig.partner_id,
                sender_app_id: sevenPayConfig.sender_app_id,
                // OIB trgovca kojim se terminal predstavlja 7pay-u. Nije nuzno
                // OIB klijenta: 7pay ga vezuje uz registriranog trgovca, pa ide
                // iz konfiguracije. Prazno -> mobilna pada na client_legal_id.
                merchant_tax_id: sevenPayConfig.merchant_tax_id || null,
                version: sevenPayConfig.version || '1.2',
                ecr_id: sevenPayConfig.ecr_id || 1234,
            } : null

            // AKD otocne iskaznice: kljucevi za SEOP iskaznice na DESFire EV3 cipu.
            // Mobilni cita testnim kljucem, a ovima pokusa kad prijava na cip ne
            // prode. Salje se samo ispravan kljuc (32 heks znaka) — krivi bi na
            // uredaju samo produzio citanje i dao istu gresku.
            const akdKeysConfig = getIntegrationsConfigData()?.akd_card_keys || {}
            const heksKljuc = (v) => (/^[0-9A-Fa-f]{32}$/.test(String(v || '').trim()) ? String(v).trim().toUpperCase() : null)
            const akdCardKeys = {
                seop_f2_ev3: heksKljuc(akdKeysConfig.seop_f2_ev3),
                seop_f3_ev3: heksKljuc(akdKeysConfig.seop_f3_ev3),
            }
            console.log('[akd] EV3 kljucevi postavljeni: F2', !!akdCardKeys.seop_f2_ev3, '| F3', !!akdCardKeys.seop_f3_ev3)

            dataToSend = {
                basic_data:basicData,
                users:usersForTerminal,
                payment_method:paymentsForTerminal,
                payment_7pay:payment7pay,
                akd_card_keys: (akdCardKeys.seop_f2_ev3 || akdCardKeys.seop_f3_ev3) ? akdCardKeys : null,
                // Sifarnik postotaka storniranja — terminal ih nudi kao izbor
                // umjesto slobodnog upisa. Ako backoffice ne odgovori, ide prazna
                // lista pa uredaj zadrzi zadnje sinkronizirane.
                storno_percentages: stornoPercentagesData?.data?.storno_percentages || [],
                // Popusti po pravu na povlasteni prijevoz. Online SEOP uz pravo
                // vrati i postotak, pa se ovo tada ne koristi; bez mreze cip daje
                // samo sifru prava i postotak se uzima odavde. Uz postotak ide i
                // oznaka je li pravo rezidentsko, za linije u modu prebivaliste.
                seop_right_discounts: seopRightDiscounts || [],
                // Dodatne karte uz vrstu karte (npr. Redovna → dojenče): uz kartu
                // roditelja dodaju se bez naplate, do max_qty po karti.
                ticket_type_extras: ticketTypeExtras || []
            }
            return(dataToSend)
            }
    } catch (error) {
        // Greska ide dalje. Dosad se vracalo `undefined`, pa je uredaj dobio
        // 200 bez podataka i javljao samo "nisu stigli u cijelosti" — bez
        // razloga, a ni u logu komunikacije uredaja se nije vidjelo zasto.
        console.log('[basic_data] neuspjeh:', error?.message || error)
        throw error
    }
}

// Brisanje memorije kad se osnovni podaci promijene. Zove ga pratitelj signala
// (syncSignalWatcher), isto kao za plovidbeni red: bez toga bi izmjena u
// portalu — novi operater, drukciji popust po pravu — cekala do minute prije
// nego uopce moze doci do uredaja, pa osvjezavanje na blagajni izgleda kao da
// ne radi.
const ocistiMemorijuSifarnika = () => {
    sifarnik = null;
};

module.exports = {
    getTerminalBasicDataHandler,
    ocistiMemorijuSifarnika,
    // Sifarnik uredaja treba i AKD zapis (broj i naziv blagajne uz poziv), pa
    // se dijeli umjesto da se isti podaci dohvacaju drugi put.
    dohvatiSifarnik
}