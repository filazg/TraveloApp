const crypto = require("crypto");
const axios = require('axios');
const { suffixOriginala, suffixKopije, qrSaSuffixom, MAX_KOPIJA } = require("../helpers/ticketCopyMark.cjs");
const { nasumicanBroj: brojKarte, DULJINA: BROJ_KARTE_DULJINA } = require("../helpers/ticketCode.cjs");
const https = require("https");
const { Op } = require("sequelize");
const { pairingDataModel } = require("../db/models/Pairing.cjs");
const { companyModel, usersModel } = require("../db/models/BasicData.cjs");
const { shiftModel } = require("../db/models/ShiftsData.cjs");
const { invoicesModel, invoiceTransportItemsModel, stornoAttemptsModel } = require("../db/models/InvoicesData.cjs");
const { ticketsGroupsModel, ticketsModel } = require("../db/models/TicketsData.cjs");
const { invoicePrintHelper, cancelInvoicePrint, copyInvoicePrint, copyAllTickets } = require("../helpers/printHelpers/invoicePrintHelper.cjs");
const { systemSettingsDataModel } = require("../db/models/Settings.cjs");
const { salesRoutesDataModel } = require("../db/models/TransportData.cjs");
const { ticketCopyPrintsModel } = require("../db/models/TicketCopyPrints.cjs");


const INV_DATE_KEYS = ["invoice_date"];

async function getInvoicesDataService(){
    const invoices = await invoicesModel.findAll({
    order: [["id", "DESC"]],
    attributes: { exclude: ["createdAt", "updatedAt"] },
  });

  return {
    invoices: invoices.map((row) => {
      const s = row.toJSON();

      for (const k of INV_DATE_KEYS) {
        if (s[k]) s[k] = new Date(s[k]).toISOString();
      }

      return s;
    }),
  }
}

async function getInvoiceDataService(data){
    const invoiceData = await invoicesModel.findOne({
      where:{
        order_number:data
      },
    order: [["id", "DESC"]],
    attributes: { exclude: ["createdAt", "updatedAt"] },
  });

  return {
    invoice: invoiceData ? invoiceData.toJSON() : null,
  }
}

async function getInvoicesDetailsDataService(data){
  console.log(data)
    const invoiceData = await invoicesModel.findOne({
      where:{
        invoice_uuid:data
      },
      order: [["id", "DESC"]],
      attributes: { exclude: ["createdAt", "updatedAt"] },
    });
    const invoiceItems = await invoiceTransportItemsModel.findAll({
      where:{
        invoice_uuid:data
      },
      order: [["id", "ASC"]],attributes: { exclude: ["createdAt", "updatedAt"] }
    })
    const ticketsGroups = await ticketsGroupsModel.findAll({
      where:{
        order_number:invoiceData.order_number
      },
      order: [["id", "ASC"]],attributes: { exclude: ["createdAt", "updatedAt"] }
    })
    let itemsToSend = []
    for(const item of invoiceItems){
      const groupsForItem = ticketsGroups.filter((group)=> group.item_uuid === item.item_uuid)
      const newItem = {
        ...item.toJSON(),
        tickets_group: groupsForItem.map(g => g.toJSON?.() ?? g)
      };
      itemsToSend = [...itemsToSend, newItem]
    }
  return {
    invoice_items: itemsToSend
  }
}

// Boat-desk pattern (kao Sunmi mobile): autoritet za fiskalnu numeraciju je LOKALNA
// SQLite baza. Boat-desk owns svoj billing_device pa lokalni counter ne kolizira s
// drugim kanalima. Mora raditi offline pa POST backendu je best-effort — invoice se
// uvijek prvo perzistira lokalno (s autoritativnim brojevima), a invoice_send='SEND'
// se postavi tek kad backend potvrdi. Pending računi se naknadno sinkroniziraju.
//
// Numeracija per (godina × billing_device_uuid):
//   • invoice_no — kontinuirano za F1 i F2 (HR fisk)
//   • invoice_fiskal_no — sekvenca samo za F1; F2 ima NULL
//   • invoice_code — "${invoice_fiskal_no}/${BP_mark}/${BD_mark}" za F1;
//                    8-znakovni random kod za F2 (vidljivi "Račun br", jer F2
//                    nema F1 fiskalnu strukturu)
//
// F2 se okida ISKLJUČIVO kad operater označi F2 fiskalizaciju uz R1 kupca —
// isto kao na mobilnoj blagajni (`buyer.f2_required`). R1 bez te oznake je
// običan F1 račun koji nosi podatke o kupcu; samo OIB kupca NIJE dovoljan.
// Postavljeni početak numeracije (preseljenje na drugo računalo) vrijedi kao
// DONJA GRANICA i samo za godinu u kojoj je postavljen. Čim lokalni računi
// prijeđu tu brojku, granica nema učinka — pa ne može uzrokovati duplikat, niti
// spriječiti godišnji reset na 1.
const applyFloor = (next, floor, year, floorYear) => {
  if (!floor || !floorYear) return next
  if (Number(floorYear) !== Number(year)) return next
  return Math.max(next, Number(floor) || 0)
}

const nextInvoiceNoLocal = async (year, billingDeviceUuid, settings) => {
  const max = await invoicesModel.max('invoice_no', {
    where: { invoice_year: year, invoice_billing_device_uuid: billingDeviceUuid },
  })
  const next = Number.isFinite(max) ? max + 1 : 1
  return applyFloor(next, settings?.next_invoice_no, year, settings?.next_invoice_year)
}
const nextInvoiceFiskalNoLocal = async (year, billingDeviceUuid, settings) => {
  const max = await invoicesModel.max('invoice_fiskal_no', {
    where: { invoice_year: year, invoice_billing_device_uuid: billingDeviceUuid },
  })
  const next = Number.isFinite(max) ? max + 1 : 1
  return applyFloor(next, settings?.next_invoice_fiskal_no, year, settings?.next_invoice_year)
}
// Trenutno stanje brojača — za prikaz u postavkama, da se početak numeracije ne
// upisuje naslijepo. Vraća i broj koji bi sljedeći račun stvarno dobio (dakle
// nakon primjene donje granice) i broj koji proizlazi samo iz lokalnih računa.
const getNextInvoiceNumbersService = async () => {
  try {
    const settings = await systemSettingsDataModel.findOne()
    const basicData = await companyModel.findOne()
    const year = new Date().getFullYear()
    const bd = basicData?.billing_device_uuid
    const maxNo = await invoicesModel.max('invoice_no', {
      where: { invoice_year: year, invoice_billing_device_uuid: bd },
    })
    const maxFiskalNo = await invoicesModel.max('invoice_fiskal_no', {
      where: { invoice_year: year, invoice_billing_device_uuid: bd },
    })
    const izLokalnih = Number.isFinite(maxNo) ? maxNo + 1 : 1
    const izLokalnihFiskal = Number.isFinite(maxFiskalNo) ? maxFiskalNo + 1 : 1
    return {
      year,
      // Ono što će sljedeći račun stvarno dobiti.
      next_invoice_no: applyFloor(izLokalnih, settings?.next_invoice_no, year, settings?.next_invoice_year),
      next_invoice_fiskal_no: applyFloor(izLokalnihFiskal, settings?.next_invoice_fiskal_no, year, settings?.next_invoice_year),
      // Ono što proizlazi samo iz lokalnih računa, bez postavljene granice.
      from_local_no: izLokalnih,
      from_local_fiskal_no: izLokalnihFiskal,
      // Postavljena granica i godina za koju vrijedi.
      floor_no: settings?.next_invoice_no ?? null,
      floor_fiskal_no: settings?.next_invoice_fiskal_no ?? null,
      floor_year: settings?.next_invoice_year ?? null,
      business_premise_fiscal_mark: basicData?.business_premise_fiscal_mark || '',
      billing_device_fiscal_mark: basicData?.billing_device_fiscal_mark || '',
    }
  } catch (error) {
    console.log('getNextInvoiceNumbersService error:', error?.message || error)
    return { error: error?.message || 'error' }
  }
}

// Alfabet bez 0/O/1/I — kod se čita s papira i prepisuje rukom. Identičan
// generator kao na mobilnoj (localSale.js), da F2 kodovi izgledaju isto bez
// obzira na kojoj je blagajni račun izdan.
const ALPHA32 = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
const randomInvoiceCodeF2 = () => {
  let s = ''
  for (let i = 0; i < 8; i++) s += ALPHA32[crypto.randomInt(0, ALPHA32.length)]
  return s
}
const buildInvoiceCode = (isF2, fiskalNo, bpMark, bdMark) => {
  if (isF2) {
    // F2 nema strukturu fiskalni_broj/BP/BD — vidljivi "Račun br" je ovaj kod.
    return randomInvoiceCodeF2()
  }
  return (fiskalNo && bpMark && bdMark) ? `${fiskalNo}/${bpMark}/${bdMark}` : null
}

// Je li račun F2, gledano iz već spremljenog računa (storno, kopija ispisa).
// Stariji računi nemaju `is_f2` — tada vrijedi `fiskal_required`, koji je do
// sada nosio istu ulogu, pa ni jedan zatečeni R1 ne mijenja tip.
const invoiceIsF2 = (invoice) => {
  if (!invoice) return false
  if (invoice.is_f2 != null) return !!invoice.is_f2
  if (invoice.fiskal_required != null) return !!invoice.fiskal_required
  return !!invoice.buyer_oib
}

// `zamjena` (zamjena karte): { stare: [{ ticket_uuid, ticket_code, lokalna }],
// postotak, priznato }. Račun tada nosi nove karte punom cijenom i stavku
// "Priznato s prethodne karte" s minusom; stare karte se zatvaraju i vežu na
// nove (lokalno odmah, na poslužitelju uz račun).
const createInvoiceService = async ({ user, items, payment, buyer, paymentData, zamjena }) => {
  try {
    const pairingDAta = await pairingDataModel.findOne();
    const token = pairingDAta.token;

    let buyerData = {}
    if(buyer){
      buyerData = buyer
    }
    const settingsData = await systemSettingsDataModel.findOne()
    const basicData = await companyModel.findOne()
    const invoiceUUID = crypto.randomBytes(16).toString("hex")
    const orderUUID = crypto.randomBytes(16).toString("hex")
    // Invoice MORA pripasti OTVORENOJ smjeni tog usera. Bez shift_open: true
    // bismo riskirali da račun završi u zatvorenoj prošloj smjeni (npr. ako user
    // nije otvorio novu) — to kvari obračun rada svakog operatera.
    const shiftData = await shiftModel.findOne({
      where: {
        operater_username: user.user_username,
        shift_open: true,
      },
      order: [['id', 'DESC']],
    })
    if (!shiftData) {
      throw new Error(`Operater ${user.user_username} nema otvorenu smjenu — račun se ne može izdati.`)
    }
    const userData = await usersModel.findOne({
      where: {
        user_username: user.user_username
      }
    })
    let itemData = []
    let ticketsGroupData = []
    let ticketsData = []

    let ticktStatus = 'ISSUED'
      if(settingsData.auto_validate){
        ticktStatus = 'VALIDATE'
    }

    for (const item of items) {
      const itemUUID = crypto.randomBytes(16).toString("hex")
      let newTicketGroup = []
      for (const ticketGroup of item.ticketsData) {
        const newGroup = {
          ticket_group_uuid: ticketGroup.ticket_group_uuid,
          ticket_type_name: ticketGroup.ticket_type_name,
          ticket_type_id: ticketGroup.ticket_type_id,
          ticket_type_uuid: ticketGroup.ticket_type_uuid,
          sales_route_uuid: item.sales_route_uuid,
          single_price: ticketGroup.single_price,
          total_price: ticketGroup.total_price,
          total_vat_base: ticketGroup.total_vat_base,
          total_vat: ticketGroup.total_vat,
          total_harbor_tax: ticketGroup.total_harbor_tax,
          shift_uuid: shiftData.shift_uuid,
          order_number: orderUUID,
          item_uuid: itemUUID,
          quantity: ticketGroup.quantity,
        }
        newTicketGroup = [...newTicketGroup, newGroup]
        ticketsGroupData = [...ticketsGroupData, newGroup]

        for (let i = 0; i < ticketGroup.quantity; i++) {
          const ticketUuid = crypto.randomBytes(16).toString("hex");
          const newTicket = {
            ticket_uuid: ticketUuid,
            ticket_code: brojKarte(),
            // Oznaka originala. Blagajna je izdaje sama i šalje je poslužitelju
            // uz kartu — inače bi poslužitelj izdao svoju, pa bi otisnuti papir
            // i zapis u bazi nosili različite znakove.
            ticket_code_suffix: suffixOriginala(ticketUuid),
            ticket_group_uuid: ticketGroup.ticket_uuid,
            ticket_type_name: ticketGroup.ticket_type_name,
            ticket_type_uuid: ticketGroup.ticket_type_uuid,
            ticket_single_price: ticketGroup.single_price,
            ticket_is_active: true,
            ticket_is_canceled: false,
            sales_route_uuid: item.sales_route_uuid,
            ticket_departure_planed: item.departure_planed || item.departure,
            ticket_departure: item.departure,
            line_code: item.line_code,
            line_name: item.line_name,
            ticket_departure_harbor_id: item.departure_harbor_id,
            ticket_departure_harbor_name: item.departure_harbor_name,
            ticket_arrival_planed: item.arrival_planed || item.arrival,
            ticket_arrival: item.arrival,
            ticket_arrival_harbor_id: item.arrival_harbor_id,
            ticket_arrival_harbor_name: item.arrival_harbor_name,
            ticket_deactivate:false,
            shift_uuid: shiftData.shift_uuid,
            order_number: orderUUID,
            order_item_uuid:ticketGroup.ticket_uuid,
            ticket_status: ticktStatus,
            // Auto-validacija je ujedno i ukrcaj: karta se nikad nece posebno
            // cvikati, pa vrijeme mora nastati ovdje. Bez njega dojava ukrcaja
            // nema `vrRemIsc`.
            ticket_validate_data: ticktStatus === 'VALIDATE' ? new Date() : null,
            card_data:ticketGroup.card_data,
            povlastica: ticketGroup.povlastica || null,
            // Dodatna karta (dojenče): veza na kartu roditelja postavlja se
            // nakon što su izdane sve karte stavke, vidi ispod.
            is_extra: !!ticketGroup.dodatna,
            seop_namjena: ticketGroup.dodatna?.seop_type || null,
            extra_of_ticket_uuid: null,
          }
          ticketsData = [...ticketsData, newTicket]
        }
      }
      // Dodatne karte se vežu uz karte roditelja iste stavke, najviše max_qty
      // po karti roditelja — redom: prve max idu uz prvu kartu, sljedeće uz
      // drugu… Veza služi ispisu („+ Dodatno" na karti roditelja) i evidenciji.
      for (const ticketGroup of item.ticketsData) {
        const d = ticketGroup.dodatna;
        if (!d) continue;
        const roditelji = ticketsData.filter((t) => t.order_item_uuid !== ticketGroup.ticket_uuid
          && t.sales_route_uuid === item.sales_route_uuid
          && t.ticket_type_uuid === d.roditelj_tip
          && !t.is_extra);
        const max = Math.max(1, Number(d.max_qty) || 1);
        ticketsData
          .filter((t) => t.order_item_uuid === ticketGroup.ticket_uuid)
          .forEach((t, k) => {
            t.extra_of_ticket_uuid = roditelji[Math.floor(k / max)]?.ticket_uuid || roditelji[0]?.ticket_uuid || null;
          });
      }
      const itemAmount = newTicketGroup
          .map(({ total_price }) => total_price)
          .reduce((sum, i) => sum + i, 0);
      const itemVatBase = newTicketGroup
          .map(({ total_vat_base }) => total_vat_base)
          .reduce((sum, i) => sum + i, 0);
      const itemVat = newTicketGroup
          .map(({ total_vat }) => total_vat)
          .reduce((sum, i) => sum + i, 0);
      const itemHarborFee = newTicketGroup
          .map(({ total_harbor_tax }) => total_harbor_tax)
          .reduce((sum, i) => sum + i, 0);

      const newItem = {
        item_uuid: itemUUID,
        invoice_uuid: invoiceUUID,
        sales_route_uuid: item.sales_route_uuid,
        line_code: item.line_code,
        line_name: item.line_name,
        departure: item.departure,
        departure_harbor_id: item.departure_harbor_id,
        departure_harbor_name: item.departure_harbor_name,
        arrival: item.arrival,
        arrival_harbor_id: item.arrival_harbor_id,
        arrival_harbor_name: item.arrival_harbor_name,
        item_amount:itemAmount,
        item_vat_base:itemVatBase,
        item_vat:itemVat,
        item_harbor_fee:itemHarborFee,
        shift_uuid: shiftData.shift_uuid,
        order_number: orderUUID,
        tickets_group: newTicketGroup,
      }
      itemData = [...itemData, newItem]
    }

    // --- Zamjena karte: provjera i stavka priznatog iznosa ---
    const stareKarte = Array.isArray(zamjena?.stare) ? zamjena.stare.filter((k) => k?.ticket_uuid) : [];
    let transferData = null;
    if (stareKarte.length) {
      // Svaka stara karta dobiva svoju novu (dodatne karte, npr. dojenče, ne
      // broje se). Bez toga bi stara ostala bez para, a putnik s dvije karte
      // ili bez ijedne.
      const noveKarte = ticketsData.filter((t) => !t.is_extra);
      if (noveKarte.length !== stareKarte.length) {
        throw new Error(`Za zamjenu dodajte ${stareKarte.length} ${stareKarte.length === 1 ? 'kartu' : 'karte'} na novom polasku (sada ${noveKarte.length}).`);
      }
      const priznato = +(Number(zamjena.priznato) || 0).toFixed(2);
      if (priznato > 0) {
        // Umanjenje se dijeli na osnovicu, PDV i lučku pristojbu u istom omjeru
        // kao nove karte — inače se te tri stavke ne bi zbrajale u ukupno.
        const ukupnoNovo = itemData.reduce((z, i) => z + Number(i.item_amount || 0), 0) || 1;
        const omjer = (polje) => itemData.reduce((z, i) => z + Number(i[polje] || 0), 0) / ukupnoNovo;
        const lucka = +(priznato * omjer('item_harbor_fee')).toFixed(2);
        const osnovica = +(priznato * omjer('item_vat_base')).toFixed(2);
        const pdv = +(priznato - lucka - osnovica).toFixed(2);
        const creditItemUuid = crypto.randomBytes(16).toString("hex");
        const oznaka = zamjena.postotak != null ? ` (${zamjena.postotak}%)` : '';
        const izvor = stareKarte.map((k) => k.ticket_code).filter(Boolean).join(', ');
        const creditGroup = {
          ticket_group_uuid: crypto.randomBytes(16).toString("hex"),
          ticket_type_name: `Priznato s prethodne karte${oznaka}${izvor ? ' — karta ' + izvor : ''}`,
          ticket_type_id: null,
          ticket_type_uuid: '',
          sales_route_uuid: '',
          single_price: -priznato,
          total_price: -priznato,
          total_vat_base: -osnovica,
          total_vat: -pdv,
          total_harbor_tax: -lucka,
          shift_uuid: shiftData.shift_uuid,
          order_number: orderUUID,
          item_uuid: creditItemUuid,
          quantity: 1,
        }
        ticketsGroupData = [...ticketsGroupData, creditGroup]
        itemData = [...itemData, {
          item_uuid: creditItemUuid,
          invoice_uuid: invoiceUUID,
          sales_route_uuid: '',
          line_code: '',
          line_name: '',
          departure: '',
          departure_harbor_id: '',
          departure_harbor_name: '',
          arrival: '',
          arrival_harbor_id: '',
          arrival_harbor_name: '',
          item_amount: -priznato,
          item_vat_base: -osnovica,
          item_vat: -pdv,
          item_harbor_fee: -lucka,
          shift_uuid: shiftData.shift_uuid,
          order_number: orderUUID,
          tickets_group: [creditGroup],
        }]
      }
      // Uparivanje stara -> nova: najprije karta iste vrste (odrasli s
      // odraslim, dijete s djetetom), tek onda bilo koja preostala.
      const slobodne = [...noveKarte]
      const pairs = stareKarte.map((k) => {
        let i = slobodne.findIndex((n) => k.ticket_type_uuid && n.ticket_type_uuid === k.ticket_type_uuid)
        if (i < 0) i = 0
        const nova = slobodne.splice(i, 1)[0]
        return { from_ticket_uuid: k.ticket_uuid, to_ticket_uuid: nova.ticket_uuid }
      })
      transferData = {
        pairs,
        percentage: Number(zamjena.postotak) || 0,
      }
    }

    // Lokalno dodjeljivanje fiskalne numeracije (autoritet je boat-desk; mora
    // raditi offline). invoice_no kontinuirano F1+F2; invoice_fiskal_no samo F1.
    // R1 = račun nosi podatke o kupcu. F2 = R1 koji uz to ide u HRFISK20
    // fiskalizaciju i kupcu se dostavlja kao e-račun. To su dvije odvojene
    // odluke; F2 bez OIB-a ne postoji, ali R1 bez F2 postoji i ostaje F1.
    const isR1 = !!buyerData.buyer_vat_id;
    const isF2 = isR1 && !!buyerData.f2_required;
    const invoiceYear = new Date().getFullYear();
    const billingDeviceUuid = basicData.billing_device_uuid;
    const invoiceNo = await nextInvoiceNoLocal(invoiceYear, billingDeviceUuid, settingsData);
    const invoiceFiskalNo = isF2 ? null : await nextInvoiceFiskalNoLocal(invoiceYear, billingDeviceUuid, settingsData);
    const invoiceCode = buildInvoiceCode(isF2, invoiceFiskalNo, basicData.business_premise_fiscal_mark, basicData.billing_device_fiscal_mark);

    const invoiceSubtotal = itemData
        .map(({ item_amount }) => item_amount)
        .reduce((sum, i) => sum + i, 0);
    const invoiceVatBase = itemData
        .map(({ item_vat_base }) => item_vat_base)
        .reduce((sum, i) => sum + i, 0);
    const invoiceVat = itemData
        .map(({ item_vat }) => item_vat)
        .reduce((sum, i) => sum + i, 0);
    const invoiceHarborFee = itemData
        .map(({ item_harbor_fee }) => item_harbor_fee)
        .reduce((sum, i) => sum + i, 0);

    const invoiceToAdd = {
      invoice_uuid: invoiceUUID,
      invoice_no: invoiceNo,
      invoice_fiskal_no: invoiceFiskalNo,
      invoice_code: invoiceCode,
      fiskal_required: isF2,
      is_f2: isF2,
      invoice_year: invoiceYear,
      invoice_date: new Date(),
      invoice_client_uuid: basicData.clinet_uuid,
      invoice_client_name: basicData.client_name,
      invoice_client_address: basicData.client_address,
      invoice_client_postal_code: basicData.client_postal_code,
      invoice_client_town: basicData.client_town,
      invoice_client_country: basicData.client_country,
      invoice_client_oib: basicData.client_legal_id,
      invoice_business_premise_uuid: basicData.business_premise_uuid,
      invoice_business_premise_name: basicData.business_premise_name,
      invoice_business_premise_address: basicData.business_premise_address,
      invoice_business_premise_postal_code: basicData.business_premise_postal_code || '',
      invoice_business_premise_postal_town: basicData.business_premise_town,
      invoice_business_premise_fiscal_mark: basicData.business_premise_fiscal_mark,
      invoice_billing_device_uuid: basicData.billing_device_uuid,
      invoice_billing_device_fiscal_mark: basicData.billing_device_fiscal_mark,
      invoice_is_pay: true,
      invoice_payment_data_uuid: 'keš',
      invoice_ZKI: "",
      invoice_operator_name: userData.user_name + ' ' + userData.user_surname,
      invoice_operator_id: userData.id,
      invoice_operator_uuid: userData.user_uuid,
      invoice_operator_mark: userData.user_mark,
      invoice_payment_method_uuid: payment.uuid,
      invoice_payment_method_name: payment.name,
      invoice_payment_method_fiscal_mark: payment.payment_type_acr,
      order_number: orderUUID,
      buyer_uuid: buyerData.buyer_uuid || '',
      buyer_name: buyerData.buyer_name || '',
      buyer_email: buyerData.buyer_email || '',
      buyer_tel: buyerData.buyer_tel || '',
      buyer_company_name: buyerData.buyer_company_name || '',
      buyer_address: buyerData.buyer_address || '',
      buyer_oib: buyerData.buyer_vat_id || '',
      buyer_postal_code: buyerData.buyer_postal_code || '',
      buyer_town: buyerData.buyer_town || '',
      buyer_country: buyerData.buyer_country || '',
      shift_uuid: shiftData.shift_uuid,
      invoice_status: 'issued',
      invoice_canceled: false,
      invoice_amount: invoiceSubtotal,
      invoice_vat_base: invoiceVatBase,
      invoice_vat: invoiceVat,
      invoice_harbor_tax: invoiceHarborFee,
      invoice_items: itemData,
      payment_data: paymentData || {},
      transfer_data: transferData,
    };

    // 1) Lokalna baza ALWAYS — racun mora postojati makar backend bude nedostupan.
    await invoicesModel.create(invoiceToAdd)
    await invoiceTransportItemsModel.bulkCreate(itemData)
    await ticketsGroupsModel.bulkCreate(ticketsGroupData)
    await ticketsModel.bulkCreate(ticketsData);

    // Zamjena: stare karte prodane na ovoj blagajni zatvaraju se odmah, a
    // njihov račun prelazi u djelomično storniran — tako se više ne može
    // stornirati u cijelosti (novac za staru kartu je već priznat na novom računu).
    if (transferData) {
      const lokalne = stareKarte.filter((k) => k.lokalna).map((k) => k.ticket_uuid)
      if (lokalne.length) {
        const zapisi = await ticketsModel.findAll({ where: { ticket_uuid: lokalne } })
        await ticketsModel.update({
          ticket_is_active: false,
          ticket_is_canceled: true,
          ticket_deactivate: true,
          ticket_status: 'CANCELED',
        }, { where: { ticket_uuid: lokalne } })
        const narudzbe = [...new Set(zapisi.map((z) => z.order_number).filter(Boolean))]
        if (narudzbe.length) {
          await invoicesModel.update(
            { invoice_status: 'canceled-partial' },
            { where: { order_number: narudzbe, invoice_status: 'issued' } }
          )
        }
      }
    }

    // 2) Print s lokalnim autoritativnim brojem. Print fail ne smije prekinuti
    // backend POST ni booking refresh — printer je opcionalni periferiji.
    const invoiceData = {
      basic_data: basicData,
      invoice: invoiceToAdd,
      tickets_groups: ticketsGroupData,
      items: itemData,
      tickets: ticketsData,
      ...(transferData ? { transfer: transferData } : {}),
    }
    // Ishod ispisa se vraća pozivatelju da operater vidi ako karta nije izašla —
    // račun je već izdan i ne smije se prekidati, ali šutnja je gore od upozorenja.
    let printResult = { invoice: false, tickets: false }
    try {
      printResult = await invoicePrintHelper(invoiceData) || printResult
    } catch (printErr) {
      console.log('invoicePrintHelper failed (printer issue?):', printErr?.message || printErr)
    }

    // 3) Backend POST — best-effort. Ako padne, invoice ostaje pending i sync
    // (syncPendingInvoicesService) će ga naknadno gurnuti.
    try {
      const sendInvoice = await axios.post(settingsData.backend_url + '/terminals/terminal/add_invoices', invoiceData, {
        headers: { authorization: 'Bearer ' + token },
        timeout: 15000,
      })
      if (sendInvoice.status === 200) {
        await invoicesModel.update({ invoice_send: 'SEND' }, { where: { invoice_uuid: invoiceUUID } })
      }
    } catch (e) {
      console.log('add_invoices backend POST failed (offline?), ostaje pending:', e?.message || e)
    }
    return { invoice_uuid: invoiceUUID, print: printResult }
  } catch (error) {
    console.log('createInvoiceService error:', error?.message || error)
    // Greška ide sučelju — prije se samo zapisala, pa je blagajnik vidio
    // "Račun je uredno izdan" i praznu košaricu, a računa nije bilo.
    return { ok: false, error: { message: error?.message || 'Račun nije izdan.' } }
  }
}

const cancelInvoiceService = async ({invoice, user, payment, paymentData, stornoPct }) => {
  try {
    // Postotak povrata bira blagajnik iz šifarnika. Bez njega — stariji poziv ili
    // prazan šifarnik — vraća se puni iznos, kako je radilo i prije. Svaki iznos
    // se zaokružuje na cent zasebno, da zbroj stavki odgovara iznosu računa.
    const stornoFactor = Number.isFinite(Number(stornoPct)) && Number(stornoPct) > 0
        ? Math.min(100, Number(stornoPct)) / 100
        : 1;
    const basicData = await companyModel.findOne()
    const pairingDAta = await pairingDataModel.findOne();
    const settingsData = await systemSettingsDataModel.findOne();
    const token = pairingDAta.token;
    const backendUrl = settingsData?.backend_url;
    const invoiceData = await invoicesModel.findOne({
      where:{
        invoice_uuid:invoice.invoice_uuid
      }
    })
    // Zadnja brana protiv dvostrukog storna. Sučelje gasi gumb, ali provjera
    // mora stajati i ovdje — storno računa je nepovratan i dva storna za istu
    // prodaju razbiju obračun smjene i fiskalnu sliku.
    if (!invoiceData) {
      return { ok: false, error: { message: 'Račun nije pronađen.' } }
    }
    if (['canceled', 'canceled-orginal', 'canceled-partial'].includes(invoiceData.invoice_status)) {
      console.log('cancelInvoiceService: račun je već storniran —', invoiceData.invoice_status)
      return { ok: false, error: { message: 'Račun je već storniran i ne može se stornirati ponovno.' } }
    }
    const rokRacuna = await provjeriRokStornaService({ invoice_uuid: invoiceData.invoice_uuid, user })
    if (!rokRacuna.allowed) {
      return { ok: false, error: { message: rokRacuna.reason } }
    }
    const itemsForInvoice = await invoiceTransportItemsModel.findAll({
      where:{
        order_number:invoiceData.order_number
      }

    })
    const ticketsGroupForInvoice = await ticketsGroupsModel.findAll({
      where:{
        order_number:invoiceData.order_number
      }

    })
    const invoiceUUID = crypto.randomBytes(16).toString("hex")
    const orderUUID = crypto.randomBytes(16).toString("hex")
    // Invoice MORA pripasti OTVORENOJ smjeni tog usera. Bez shift_open: true
    // bismo riskirali da račun završi u zatvorenoj prošloj smjeni (npr. ako user
    // nije otvorio novu) — to kvari obračun rada svakog operatera.
    const shiftData = await shiftModel.findOne({
      where: {
        operater_username: user.user_username,
        shift_open: true,
      },
      order: [['id', 'DESC']],
    })
    if (!shiftData) {
      throw new Error(`Operater ${user.user_username} nema otvorenu smjenu — račun se ne može izdati.`)
    }
    // Lokalna numeracija (autoritet je boat-desk; mora raditi offline).
    // Storno prati tip izvornog računa — storno F2 računa je F2, storno običnog
    // R1 računa ide u F1 sekvencu kao i original.
    const isF2 = invoiceIsF2(invoiceData);
    const invoiceYear = new Date().getFullYear();
    const billingDeviceUuid = invoiceData.invoice_billing_device_uuid;
    const invoiceNo = await nextInvoiceNoLocal(invoiceYear, billingDeviceUuid, settingsData);
    const invoiceFiskalNo = isF2 ? null : await nextInvoiceFiskalNoLocal(invoiceYear, billingDeviceUuid, settingsData);
    const invoiceCode = buildInvoiceCode(isF2, invoiceFiskalNo, invoiceData.invoice_business_premise_fiscal_mark, invoiceData.invoice_billing_device_fiscal_mark);

    let itemsToAdd = []
    let ticketsGroupToAdd = []

    for(const item of itemsForInvoice){
      const groupsForItem = ticketsGroupForInvoice.filter((group)=>group.item_uuid === item.item_uuid)
      const itemUUID = crypto.randomBytes(16).toString("hex")
      let groupForItem = []
      for(const group of groupsForItem){
            const newGroup = {
              ticket_group_uuid: group.ticket_group_uuid,
              ticket_type_name: group.ticket_type_name,
              ticket_type_id: group.ticket_type_id,
              ticket_type_uuid: group.ticket_type_uuid,
              sales_route_uuid: group.sales_route_uuid,
              single_price: +(Number(group.single_price) * stornoFactor).toFixed(2),
              total_price: +(Number(group.total_price) * stornoFactor).toFixed(2),
              total_vat_base: +(Number(group.total_vat_base) * stornoFactor).toFixed(2),
              total_vat: +(Number(group.total_vat) * stornoFactor).toFixed(2),
              total_harbor_tax: +(Number(group.total_harbor_tax) * stornoFactor).toFixed(2),
              shift_uuid: shiftData.shift_uuid,
              order_number: orderUUID,
              item_uuid: itemUUID,
              quantity: group.quantity,
          }
          groupForItem = [...groupForItem, newGroup]
          ticketsGroupToAdd = [...ticketsGroupToAdd, newGroup]
      }
      const newItem = {
        item_uuid: itemUUID,
        invoice_uuid: invoiceUUID,
        sales_route_uuid: item.sales_route_uuid,
        line_code: item.line_code,
        line_name: item.line_name,
        departure: item.departure,
        departure_harbor_id: item.departure_harbor_id,
        departure_harbor_name: item.departure_harbor_name,
        arrival: item.arrival,
        arrival_harbor_id: item.arrival_harbor_id,
        arrival_harbor_name: item.arrival_harbor_name,
        item_amount:+(Number(item.item_amount) * stornoFactor).toFixed(2) * -1,
        item_vat_base:+(Number(item.item_vat_base) * stornoFactor).toFixed(2) * -1,
        item_vat:+(Number(item.item_vat) * stornoFactor).toFixed(2) * -1,
        item_harbor_fee:+(Number(item.item_harbor_fee) * stornoFactor).toFixed(2) * -1,
        shift_uuid: shiftData.shift_uuid,
        order_number: orderUUID,
        tickets_group: groupForItem,
        }
        
      itemsToAdd = [...itemsToAdd, newItem]
    }

    // Storno R1 račun nasljeđuje OIB iz originala — bez podataka o kupcu
    // storno ne bi bio uparen s računom koji ispravlja.
    const invoiceToAdd = {
      invoice_uuid: invoiceUUID,
      invoice_no: invoiceNo,
      invoice_fiskal_no: invoiceFiskalNo,
      invoice_code: invoiceCode,
      fiskal_required: isF2,
      is_f2: isF2,
      invoice_year: invoiceYear,
      invoice_date: new Date(),
      invoice_client_uuid: invoiceData.invoice_client_uuid,
      invoice_client_name: invoiceData.invoice_client_name,
      invoice_client_address: invoiceData.invoice_client_address,
      invoice_client_postal_code: invoiceData.invoice_client_postal_code,
      invoice_client_town: invoiceData.invoice_client_town,
      invoice_client_country: invoiceData.invoice_client_country,
      invoice_client_oib: invoiceData.invoice_client_oib,
      invoice_business_premise_uuid: invoiceData.invoice_business_premise_uuid,
      invoice_business_premise_name: invoiceData.invoice_business_premise_name,
      invoice_business_premise_address: invoiceData.invoice_business_premise_address,
      invoice_business_premise_postal_code: invoiceData.invoice_business_premise_postal_code || '',
      invoice_business_premise_postal_town: invoiceData.invoice_business_premise_postal_town,
      invoice_business_premise_fiscal_mark: invoiceData.invoice_business_premise_fiscal_mark,
      invoice_billing_device_uuid: invoiceData.invoice_billing_device_uuid,
      invoice_billing_device_fiscal_mark: invoiceData.invoice_billing_device_fiscal_mark,
      invoice_is_pay: true,
      invoice_payment_data_uuid: 'keš',
      invoice_ZKI: "",
      //invoice_method_name: "terminal",
      invoice_operator_name: user.user_name + ' ' + user.user_surname,
      invoice_operator_id: user.id,
      invoice_operator_uuid: user.user_uuid,
      invoice_operator_mark: user.user_mark,
      invoice_payment_method_uuid: payment.uuid,
      invoice_payment_method_name: payment.name,
      invoice_payment_method_fiscal_mark: payment.payment_type_acr || payment.acr,
      order_number: orderUUID,
      buyer_uuid: invoiceData.buyer_uuid || '',
      buyer_name: invoiceData.buyer_name || '',
      buyer_email: invoiceData.buyer_email || '',
      buyer_tel: invoiceData.buyer_tel || '',
      buyer_company_name: invoiceData.buyer_company_name || '',
      buyer_address: invoiceData.buyer_address || '',
      buyer_oib: invoiceData.buyer_oib || '',
      buyer_postal_code: invoiceData.buyer_postal_code || '',
      buyer_town: invoiceData.buyer_town || '',
      buyer_country: invoiceData.buyer_country || '',
      shift_uuid: shiftData.shift_uuid,
      //shift_closed: false,
      invoice_status: 'canceled',
      invoice_canceled: true,
      invoice_amount:+(Number(invoiceData.invoice_amount) * stornoFactor).toFixed(2) * -1,
      invoice_vat_base: +(Number(invoiceData.invoice_vat_base) * stornoFactor).toFixed(2) * -1,
      invoice_vat: +(Number(invoiceData.invoice_vat) * stornoFactor).toFixed(2) * -1,
      invoice_harbor_tax: +(Number(invoiceData.invoice_harbor_tax) * stornoFactor).toFixed(2) * -1,
      invoice_items: itemsToAdd,
      payment_data: paymentData || {},
      invoice_canceled_pair:invoiceData.invoice_uuid
    };
    // Karte koje ovaj storno poništava — sve još aktivne karte računa.
    const karteRacuna = (await ticketsModel.findAll({ where: { order_number: invoiceData.order_number } }))
      .map((k) => k.toJSON())
      .filter((k) => !(k.ticket_status === 'CANCELED' || k.ticket_is_canceled || k.ticket_deactivate));
    invoiceToAdd.storno_data = await stornoBlok(karteRacuna, stornoPct);
    // 1) Lokalna baza prvi.
    await invoicesModel.update({
      invoice_status:'canceled-orginal',
      invoice_canceled:true,
      invoice_canceled_pair:invoiceToAdd.invoice_uuid
    },{
      where:{
        invoice_uuid:invoiceData.invoice_uuid
      }
    })
    await invoicesModel.create(invoiceToAdd)
    await invoiceTransportItemsModel.bulkCreate(itemsToAdd)
    await ticketsGroupsModel.bulkCreate(ticketsGroupToAdd)
    await ticketsModel.update({
        ticket_is_active: false,
        ticket_is_canceled: true,
        ticket_deactivate:true,
        shift_uuid: shiftData.shift_uuid,
        ticket_status: 'CANCELED'
    },{
      where:{
        order_number:invoiceData.order_number
      }
    });

    // 2) Print s lokalnim autoritativnim brojem. Print fail ne smije prekinuti POST.
    const invoiceDataForPrint = {
      basic_data:basicData,
      invoice: invoiceToAdd,
      tickets_groups: ticketsGroupToAdd,
      items: itemsToAdd,
    }
    let printed = false
    try {
      printed = await cancelInvoicePrint(invoiceDataForPrint)
    } catch (printErr) {
      console.log('cancelInvoicePrint failed (printer issue?):', printErr?.message || printErr)
    }

    // 3) Backend POST — best-effort. Ako padne, ostaje pending i sync će gurnuti.
    if (!backendUrl) {
      console.log('cancelInvoiceService: backend_url nije postavljen — ostaje pending za sync.');
      return { ok: true, printed }
    }
    const stornoEnvelope = {
      basic_data: basicData,
      invoice: invoiceToAdd,
      tickets_groups: ticketsGroupToAdd,
      items: itemsToAdd,
      tickets: [],
      storno: invoiceToAdd.storno_data,
    }
    try {
      const sendInvoice = await axios.post(backendUrl + "/terminals/terminal/add_invoices", stornoEnvelope, {
        headers: { authorization: "Bearer " + token },
        timeout: 15000,
      });
      if (sendInvoice.status === 200) {
        await invoicesModel.update({ invoice_send: 'SEND' }, { where: { invoice_uuid: invoiceToAdd.invoice_uuid } })
      }
    } catch (e) {
      console.log('storno backend POST failed (offline?), ostaje pending:', e?.message || e);
    }
    return { ok: true, printed }
  } catch (error) {
    console.log(error)
    // Greška se vraća sučelju — prije se samo zapisala, pa je blagajnik
    // dobio poruku o uspješnom stornu, a storna nije bilo (npr. bez otvorene smjene).
    return { ok: false, error: { message: error?.message || 'Storno nije uspio.' } }
  }
}

const printInvoiceCopyService = async (data)=>{
  try {
    const basicData = await companyModel.findOne()
    const invoiceData = await invoicesModel.findOne({
      where:{
        invoice_uuid:data
      },
      order: [["id", "DESC"]],
      attributes: { exclude: ["createdAt", "updatedAt"] },
    });
    const invoiceItems = await invoiceTransportItemsModel.findAll({
      where:{
        invoice_uuid:data
      },
      order: [["id", "ASC"]],attributes: { exclude: ["createdAt", "updatedAt"] }
    })
    const ticketsGroups = await ticketsGroupsModel.findAll({
      where:{
        order_number:invoiceData.order_number
      },
      order: [["id", "ASC"]],attributes: { exclude: ["createdAt", "updatedAt"] }
    })
    let itemsToSend = []
    for(const item of invoiceItems){
      const groupsForItem = ticketsGroups.filter((group)=> group.item_uuid === item.item_uuid)
      const newItem = {
        ...item.toJSON(),
        tickets_group: groupsForItem.map(g => g.toJSON?.() ?? g)
      };
      console.log('IS MODEL:', typeof item.toJSON === 'function');
      itemsToSend = [...itemsToSend, newItem]
    }
    const dataToSend = {
      basic_data:basicData,
      invoice: invoiceData,
      tickets_groups: ticketsGroups,
      items: itemsToSend,
      // Bez ovoga printInvoice ne zna da je kopija pa natpis KOPIJA RAČUNA nije
      // izlazio — kopija je izgledala identično originalu. Kopije karata su ovu
      // zastavicu slale od početka, račun ne.
      copy: true,
    }
    // Ishod se vraća pozivatelju — F2 račun se ne ispisuje, pa blagajnik mora
    // dobiti poruku umjesto tihog "ništa se nije dogodilo".
    return await copyInvoicePrint(dataToSend)

  } catch (error) {
    console.log(error)
    return { printed: false, reason: 'error' }
  }
}

// Kopija dobiva svoja tri znaka ovdje, na blagajni. Račun oznake je poznat
// (redni broj kopije + marker iz uuid-a karte), pa poslužitelj za ispis nije
// potreban — blagajna mora ispisati kopiju i kad veze nema.
//
// Redni broj se broji iz onoga što je ova blagajna sama ispisala. Ista karta
// zna dobiti kopiju i drugdje — na mobilnoj, u portalu — pa se brojevi mogu
// poklopiti; u kontroli je to dvije kopije istog rednog broja i samo po sebi
// podatak. Poslužitelj se obavještava naknadno, iz reda neposlanih.
const oznaciKopije = async (tickets) => {
    if (!tickets?.length) return tickets;
    const basic = await companyModel.findOne().catch(() => null);
    const trenutak = new Date();

    const oznacene = [];
    for (const t of tickets) {
        const red = t.toJSON ? t.toJSON() : { ...t };
        try {
            const zadnja = await ticketCopyPrintsModel.max('copy_no', {
                where: { ticket_uuid: red.ticket_uuid },
            });
            const broj = (Number.isFinite(Number(zadnja)) ? Number(zadnja) : 0) + 1;
            // Iznad dvadeset i četvrte kopije redni broj ne stane u dva znaka.
            // Ispis se svejedno bilježi — dogodio se — samo mu oznaka ne nosi broj.
            const suffix = broj <= MAX_KOPIJA ? suffixKopije(red.ticket_uuid, broj) : null;

            await ticketCopyPrintsModel.create({
                ticket_uuid: red.ticket_uuid,
                ticket_code: red.ticket_code || null,
                copy_no: broj,
                suffix,
                printed_at: trenutak,
                operator_name: red.operater_name || null,
                billing_device_uuid: basic?.billing_device_uuid || null,
                billing_device_name: basic?.billing_device_name || null,
                business_premise_name: basic?.business_premise_name || null,
                synced: false,
            });

            oznacene.push(suffix ? { ...red, ticket_code_suffix: suffix } : red);
        } catch (error) {
            // Neuspjela evidencija ne smije zaustaviti ispis: putnik čeka kartu.
            console.log('oznaciKopije: kopija ide bez nove oznake:', error?.message || error);
            oznacene.push(red);
        }
    }
    return oznacene;
};

// Prijava ispisanih kopija poslužitelju. Šalje se i redni broj — blagajna ga je
// već dodijelila i otisnula na papir, pa ga poslužitelj zadržava umjesto da
// dodijeli svoj.
const syncPendingCopyPrintsService = async () => {
    try {
        const settings = await systemSettingsDataModel.findOne();
        const pairing = await pairingDataModel.findOne();
        const backendUrl = settings?.backend_url;
        const token = pairing?.token;
        if (!backendUrl || !token) return { ok: false, reason: 'no_backend_url_or_token' };

        const pending = await ticketCopyPrintsModel.findAll({
            where: { synced: false },
            order: [['id', 'ASC']],
            limit: 200,
        });
        if (!pending.length) return { ok: true, total: 0, pushed: 0 };

        let pushed = 0;
        for (const red of pending) {
            try {
                const odgovor = await axios.post(
                    backendUrl + '/terminals/terminal/ticket_copy_print',
                    {
                        copies: [{
                            ticket_uuid: red.ticket_uuid,
                            ticket_code: red.ticket_code,
                            copy_no: red.copy_no,
                            // Oznaka je vec otisnuta na papiru; posluzitelj je
                            // zadrzava umjesto da racuna svoju.
                            suffix: red.suffix,
                            printed_at: red.printed_at,
                            operator_name: red.operator_name,
                            billing_device_uuid: red.billing_device_uuid,
                            billing_device_name: red.billing_device_name,
                            business_premise_name: red.business_premise_name,
                            origin: 'desk',
                        }],
                    },
                    { headers: { Authorization: `Bearer ${token}` }, timeout: 15000, validateStatus: () => true },
                );
                // Poslužitelj koji je odgovorio i odbio (npr. karte nema) neće
                // primiti ni sljedeći put, pa zapis izlazi iz reda — pokušaj je
                // ostao zabilježen ovdje. Mrežna greška i 5xx se ponavljaju.
                if (odgovor.status === 200 || (odgovor.status >= 400 && odgovor.status < 500)) {
                    await ticketCopyPrintsModel.update({ synced: true }, { where: { id: red.id } });
                    pushed++;
                } else {
                    break;
                }
            } catch (error) {
                console.log('syncPendingCopyPrintsService: kopija', red.ticket_uuid, 'ostaje u redu:', error?.message || error);
                break;
            }
        }
        return { ok: true, total: pending.length, pushed };
    } catch (error) {
        console.log('syncPendingCopyPrintsService error:', error?.message || error);
        return { ok: false, reason: error?.message || 'error' };
    }
};

const printAllTicketsCopyService = async(data)=>{
  try {
    const invoiceData = await invoicesModel.findOne({
      where:{
        invoice_uuid:data
      },
      order: [["id", "DESC"]],
      attributes: { exclude: ["createdAt", "updatedAt"] },
    });
    const ticketsData = await ticketsModel.findAll({
      where:{
        order_number:invoiceData.order_number
      }
    })
    // Stornirane karte se preskaču, ostale s računa se ispišu. Kod djelomičnog
    // storna račun i dalje ima valjane karte pa ispis ne treba odbiti u cijelosti.
    const zaIspis = ticketsData.filter((t) => !(t.ticket_status === 'CANCELED' || t.ticket_is_canceled || t.ticket_deactivate))
    if (!zaIspis.length) {
      console.log('KOPIJE KARATA — sve karte računa su stornirane, ispis preskočen.')
      return { printed: false, reason: 'storno' }
    }
    const dataToSend = {
      tickets: await oznaciKopije(zaIspis),
      copy:true
    }
    const ispisano = await copyAllTickets(dataToSend)
    if (!ispisano) return { printed: false, reason: 'printer' }
    return { printed: true, skipped: ticketsData.length - zaIspis.length }
  } catch (error) {
    console.log(error)
    return { printed: false, reason: 'error' }
  }
}

const printTicketCopyService = async(data)=>{
  try {
    const ticketData = await ticketsModel.findAll({
      where:{
        ticket_code:data
      }
    })
    // Stornirana karta se ne ispisuje — ne vrijedi za ukrcaj, a otisnuta
    // izgleda kao valjana.
    const zaIspis = ticketData.filter((t) => !(t.ticket_status === 'CANCELED' || t.ticket_is_canceled || t.ticket_deactivate))
    if (!zaIspis.length) {
      console.log('KOPIJA KARTE — karta je stornirana, ispis preskočen.')
      return { printed: false, reason: 'storno' }
    }
    const dataToSend = {
      tickets: await oznaciKopije(zaIspis),
      copy:true
    }
    const ispisano = await copyAllTickets(dataToSend)
    return ispisano ? { printed: true } : { printed: false, reason: 'printer' }
  } catch (error) {
    console.log(error)
  }
}

const TIC_DATE_KEYS = ["ticket_departure_planed","ticket_departure", "ticket_arrival_planed", "ticket_arrival"];

const getTicketsDataService = async()=>{
  try {
    const ticketsData = await ticketsModel.findAll({
      order: [["id", "DESC"]],attributes: { exclude: ["createdAt", "updatedAt"] }
    })
    return {
      tickets: ticketsData.map((b) => b.toJSON()),
    }
  } catch (error) {
    console.log(error)
  }
}

const cancelTicketService = async ({ticket, tickets, user, payment, paymentData, stornoPct })=>{
  try {
    let printed = false
    const basicData = await companyModel.findOne()
    const pairingDAta = await pairingDataModel.findOne();
    const settingsData = await systemSettingsDataModel.findOne();
    const token = pairingDAta.token;
    const backendUrl = settingsData?.backend_url;
    if (!backendUrl) console.log('cancelTicketService: backend_url nije postavljen u Settings.');
    // Storno jedne ili više karata iste kupnje — jedan storno račun, stavka po
    // karti. `tickets` (više karata) ima prednost; stariji poziv šalje `ticket`.
    const ulaz = (Array.isArray(tickets) && tickets.length ? tickets : [ticket]).filter((t) => t?.ticket_uuid)
    if (!ulaz.length) return { ok: false, error: { message: 'Karta nije pronađena.' } }
    const narudzba = ulaz[0].order_number
    if (ulaz.some((t) => t.order_number !== narudzba)) {
      return { ok: false, error: { message: 'Odabrane karte nisu iz iste kupnje.' } }
    }
    const invoiceData = await invoicesModel.findOne({
      where:{
        order_number: narudzba
      }
    })
    // Zadnja brana protiv dvostrukog storna — stanje se čita iz baze, ne iz
    // onoga što je poslalo sučelje, jer se lista karata zna zadržati u
    // memoriji nakon što je karta već stornirana.
    const stanja = []
    for (const t of ulaz) {
      const st = await ticketsModel.findOne({ where: { ticket_uuid: t.ticket_uuid } })
      if (!st) return { ok: false, error: { message: `Karta ${t.ticket_code || ''} nije pronađena.` } }
      if (st.ticket_status === 'CANCELED' || st.ticket_is_canceled || st.ticket_deactivate) {
        console.log('cancelTicketService: karta je već stornirana —', st.ticket_code)
        return { ok: false, error: { message: `Karta ${st.ticket_code} je već stornirana i ne može se stornirati ponovno.` } }
      }
      const rok = await provjeriRokStornaService({ ticket_uuid: st.ticket_uuid, user })
      if (!rok.allowed) {
        return { ok: false, error: { message: ulaz.length > 1 ? `Karta ${st.ticket_code}: ${rok.reason}` : rok.reason } }
      }
      stanja.push(st)
    }

    const invoiceUUID = crypto.randomBytes(16).toString("hex")
    const orderUUID = crypto.randomBytes(16).toString("hex")
    // Invoice MORA pripasti OTVORENOJ smjeni tog usera. Bez shift_open: true
    // bismo riskirali da račun završi u zatvorenoj prošloj smjeni (npr. ako user
    // nije otvorio novu) — to kvari obračun rada svakog operatera.
    const shiftData = await shiftModel.findOne({
      where: {
        operater_username: user.user_username,
        shift_open: true,
      },
      order: [['id', 'DESC']],
    })
    if (!shiftData) {
      throw new Error(`Operater ${user.user_username} nema otvorenu smjenu — račun se ne može izdati.`)
    }
    // Lokalna numeracija (autoritet je boat-desk; mora raditi offline).
    // Storno prati tip izvornog računa — vidi cancelInvoiceService.
    const isF2 = invoiceIsF2(invoiceData);
    const invoiceYear = new Date().getFullYear();
    const billingDeviceUuid = basicData.billing_device_uuid;
    const invoiceNo = await nextInvoiceNoLocal(invoiceYear, billingDeviceUuid, settingsData);
    const invoiceFiskalNo = isF2 ? null : await nextInvoiceFiskalNoLocal(invoiceYear, billingDeviceUuid, settingsData);
    const invoiceCode = buildInvoiceCode(isF2, invoiceFiskalNo, basicData.business_premise_fiscal_mark, basicData.billing_device_fiscal_mark);

    let itemsToAdd = []
    let ticketsGroupToAdd = []

    // Postotak povrata bira blagajnik iz šifarnika (isto kao na mobilnoj). Ako
    // ga nema — stariji poziv ili prazan šifarnik — vraća se puni iznos, kako je
    // radilo i prije. Zaokružuje se na cent prije razrade PDV-a i lučke
    // pristojbe, da zbroj stavki odgovara iznosu računa.
    const stornoFactor = Number.isFinite(Number(stornoPct)) && Number(stornoPct) > 0
        ? Math.min(100, Number(stornoPct)) / 100
        : 1;
    const r2 = (x) => +Number(x).toFixed(2)
    let ukupno = 0, ukupnoOsnovica = 0, ukupnoPdv = 0, ukupnoLucka = 0
    for (const tState of stanja) {
      const t = tState.toJSON()
      const refundPrice = r2(Number(t.ticket_single_price) * stornoFactor)
      // Ista razrada kao do sada: 6 % lučka pristojba, ostatak s 25 % PDV-a.
      const bezLucke = r2(refundPrice * 0.94)
      const osnovica = r2(bezLucke / 1.25)
      const pdv = r2(bezLucke - osnovica)
      const lucka = r2(refundPrice - bezLucke)
      ukupno += refundPrice; ukupnoOsnovica += osnovica; ukupnoPdv += pdv; ukupnoLucka += lucka
      const itemUUID = crypto.randomBytes(16).toString("hex")
      const newGroup = {
        ticket_group_uuid: crypto.randomBytes(16).toString("hex"),
        ticket_type_name: t.ticket_type_name,
        ticket_type_id: t.ticket_type_id,
        ticket_type_uuid: t.ticket_type_uuid,
        sales_route_uuid: t.sales_route_uuid,
        single_price: refundPrice,
        total_price: refundPrice,
        total_vat_base: osnovica,
        total_vat: pdv,
        total_harbor_tax: lucka,
        shift_uuid: shiftData.shift_uuid,
        order_number: orderUUID,
        item_uuid: itemUUID,
        quantity: -1,
      }
      ticketsGroupToAdd = [...ticketsGroupToAdd, newGroup]
      itemsToAdd = [...itemsToAdd, {
        item_uuid: itemUUID,
        invoice_uuid: invoiceUUID,
        sales_route_uuid: t.sales_route_uuid,
        line_code: t.line_code,
        line_name: t.line_name,
        departure: t.ticket_departure,
        departure_harbor_id: t.ticket_departure_harbor_id,
        departure_harbor_name: t.ticket_departure_harbor_name,
        arrival: t.ticket_arrival,
        arrival_harbor_id: t.ticket_arrival_harbor_id,
        arrival_harbor_name: t.ticket_arrival_harbor_name,
        item_amount: refundPrice,
        item_vat_base: osnovica,
        item_vat: pdv,
        item_harbor_fee: lucka,
        shift_uuid: shiftData.shift_uuid,
        order_number: orderUUID,
        tickets_group: [newGroup],
      }]
    }

      // Storno karte nasljeđuje OIB iz originala — bez podataka o kupcu storno
      // ne bi bio uparen s računom koji ispravlja.
      const invoiceToAdd = {
        invoice_uuid: invoiceUUID,
        invoice_no: invoiceNo,
        invoice_fiskal_no: invoiceFiskalNo,
        invoice_code: invoiceCode,
        fiskal_required: isF2,
        is_f2: isF2,
        invoice_year: invoiceYear,
        invoice_date: new Date(),
        invoice_client_uuid: basicData.clinet_uuid,
        invoice_client_name: basicData.client_name,
        invoice_client_address: basicData.client_address,
        invoice_client_postal_code: basicData.client_postal_code,
        invoice_client_town: basicData.client_town,
        invoice_client_country: basicData.client_country,
        invoice_client_oib: basicData.client_legal_id,
        invoice_business_premise_uuid: basicData.business_premise_uuid,
        invoice_business_premise_name: basicData.business_premise_name,
        invoice_business_premise_address: basicData.business_premise_address,
        invoice_business_premise_postal_code: basicData.business_premise_postal_code || '',
        invoice_business_premise_postal_town: basicData.business_premise_town,
        invoice_business_premise_fiscal_mark: basicData.business_premise_fiscal_mark,
        invoice_billing_device_uuid: basicData.billing_device_uuid,
        invoice_billing_device_fiscal_mark: basicData.billing_device_fiscal_mark,
        invoice_is_pay: true,
        invoice_payment_data_uuid: 'keš',
        invoice_ZKI: "",
        invoice_operator_name: user.user_name + ' ' + user.user_surname,
        invoice_operator_id: user.id,
        invoice_operator_uuid: user.user_uuid,
        invoice_operator_mark: user.user_mark,
        invoice_payment_method_uuid: payment.uuid,
        invoice_payment_method_name: payment.name,
        invoice_payment_method_fiscal_mark: payment.payment_type_acr,
        order_number: orderUUID,
        buyer_uuid: invoiceData.buyer_uuid || '',
        buyer_name: invoiceData.buyer_name || '',
        buyer_email: invoiceData.buyer_email || '',
        buyer_tel: invoiceData.buyer_tel || '',
        buyer_company_name: invoiceData.buyer_company_name || '',
        buyer_address: invoiceData.buyer_address || '',
        buyer_oib: invoiceData.buyer_oib || '',
        buyer_postal_code: invoiceData.buyer_postal_code || '',
        buyer_town: invoiceData.buyer_town || '',
        buyer_country: invoiceData.buyer_country || '',
        shift_uuid: shiftData.shift_uuid,
        invoice_status: 'canceled',
        invoice_canceled: true,
        // Iznosi storno računa su negativni zbrojevi stavki. Prije je PDV i
        // lučka pristojba zbog prednosti operatora ispadala s krivim
        // predznakom (a - b * -1 = a + b).
        invoice_amount: -r2(ukupno),
        invoice_vat_base: -r2(ukupnoOsnovica),
        invoice_vat: -r2(ukupnoPdv),
        invoice_harbor_tax: -r2(ukupnoLucka),
        invoice_items: itemsToAdd,
        payment_data: paymentData || {},
        invoice_canceled_pair:invoiceData.invoice_uuid
      };
      invoiceToAdd.storno_data = await stornoBlok(stanja.map((st) => st.toJSON()), stornoPct);

      // 1) Lokalna baza prvi.
      await invoicesModel.update({
          invoice_status:'canceled-partial',
          invoice_canceled:true,
          invoice_canceled_pair:invoiceToAdd.invoice_uuid
        },{
          where:{
            invoice_uuid:invoiceData.invoice_uuid
          }
        })
      await invoicesModel.create(invoiceToAdd)
      await invoiceTransportItemsModel.bulkCreate(itemsToAdd)
      await ticketsGroupsModel.bulkCreate(ticketsGroupToAdd)
      await ticketsModel.update({
          ticket_is_active: false,
          ticket_is_canceled: true,
          ticket_deactivate:true,
          shift_uuid: shiftData.shift_uuid,
          ticket_status: 'CANCELED'
      },{
        where:{
          ticket_uuid: stanja.map((st) => st.ticket_uuid)
        }
      });

      // 2) Print s lokalnim autoritativnim brojem. Print fail ne smije prekinuti POST.
      const invoiceDataForPrint = {
        basic_data:basicData,
        invoice: invoiceToAdd,
        tickets_groups: ticketsGroupToAdd,
        items: itemsToAdd,
      }
      try {
        printed = await cancelInvoicePrint(invoiceDataForPrint)
      } catch (printErr) {
        console.log('cancelInvoicePrint (ticket) failed (printer issue?):', printErr?.message || printErr)
      }

      // 3) Backend POST — best-effort. Ako padne, ostaje pending i sync će gurnuti.
      if (!backendUrl) {
        console.log('cancelTicketService: backend_url nije postavljen — ostaje pending za sync.');
        return { ok: true, printed }
      }
      const stornoEnvelope = {
        basic_data: basicData,
        invoice: invoiceToAdd,
        tickets_groups: ticketsGroupToAdd,
        items: itemsToAdd,
        tickets: [],
        storno: invoiceToAdd.storno_data,
      }
      try {
        const sendInvoice = await axios.post(backendUrl + "/terminals/terminal/add_invoices", stornoEnvelope, {
          headers: { authorization: "Bearer " + token },
          timeout: 15000,
        });
        if (sendInvoice.status === 200) {
          await invoicesModel.update({ invoice_send: 'SEND' }, { where: { invoice_uuid: invoiceToAdd.invoice_uuid } })
        }
      } catch (e) {
        console.log('cancelTicket backend POST failed (offline?), ostaje pending:', e?.message || e);
      }
      return { ok: true, printed }

  } catch (error) {
    console.log(error)
    // Greška se vraća sučelju — prije se samo zapisala, pa je blagajnik
    // dobio poruku o uspješnom stornu, a storna nije bilo (npr. bez otvorene smjene).
    return { ok: false, error: { message: error?.message || 'Storno nije uspio.' } }
  }
}

// Povuče autoritativni F2 (YesCor) status iz backenda za jedan račun i upiše
// yescor_* polja u lokalni invoice. Koristi se za F2 status kolonu u listi
// računa — backend YesCor poller je autoritet, desk samo prikazuje.
const refreshInvoiceF2StatusService = async (invoiceUuid) => {
  try {
    if (!invoiceUuid) return { ok: false, reason: 'no_uuid' }
    const settingsData = await systemSettingsDataModel.findOne()
    const pairingData = await pairingDataModel.findOne()
    const backendUrl = settingsData?.backend_url
    if (!backendUrl) return { ok: false, reason: 'no_backend_url' }
    const response = await axios.get(backendUrl + '/terminals/terminal/invoice/' + invoiceUuid, {
      headers: { authorization: 'Bearer ' + pairingData.token },
      timeout: 15000,
      validateStatus: () => true,
    })
    if (response.status !== 200) return { ok: false, reason: 'http_' + response.status }
    const remoteInvoice = response.data?.data?.invoice
    if (!remoteInvoice) return { ok: false, reason: 'no_invoice' }
    await invoicesModel.update({
      yescor_document_id: remoteInvoice.yescor_document_id ?? null,
      yescor_status: remoteInvoice.yescor_status ?? null,
      yescor_fiscalization_status: remoteInvoice.yescor_fiscalization_status ?? null,
      yescor_error_message: remoteInvoice.yescor_error_message ?? null,
      yescor_last_sync_at: remoteInvoice.yescor_last_sync_at ?? null,
      fiskal_required: remoteInvoice.fiskal_required ?? null,
      invoice_fiskal_no: remoteInvoice.invoice_fiskal_no ?? null,
    }, { where: { invoice_uuid: invoiceUuid } })
    return { ok: true }
  } catch (error) {
    console.log('refreshInvoiceF2StatusService error:', error?.message || error)
    return { ok: false, reason: error?.message || 'error' }
  }
}

// Bulk refresh F2 statusa za sve lokalne F2 račune čija fiskalizacija nije
// uspješno završena. R1 računi bez F2 oznake se ovdje ne pojavljuju jer uopće
// ne idu u YesCor. Pozovi prilikom otvaranja liste računa.
const refreshPendingF2InvoicesService = async () => {
  try {
    const pending = await invoicesModel.findAll({
      where: { fiskal_required: true },
      attributes: ['invoice_uuid', 'yescor_fiscalization_status'],
    })
    const toRefresh = pending.filter(p => p.yescor_fiscalization_status !== 'successful')
    let updated = 0
    for (const row of toRefresh) {
      const result = await refreshInvoiceF2StatusService(row.invoice_uuid)
      if (result.ok) updated++
    }
    return { ok: true, checked: toRefresh.length, updated }
  } catch (error) {
    console.log('refreshPendingF2InvoicesService error:', error?.message || error)
    return { ok: false, reason: error?.message || 'error' }
  }
}

// Sync pending računa: pošalje backendu sve lokalne fakture kojima invoice_send !== 'SEND'.
// Backend (addTerminalSaleController) je idempotentan po invoice_uuid pa je retry siguran.
// Pozovi pri startu app-a i nakon svake nove prodaje (best-effort, ne ruši UI).
const syncPendingInvoicesService = async () => {
  // Pokušaji storna izvan roka putuju uz zaostale račune.
  await posaljiPokusajeStorna();
  try {
    const settingsData = await systemSettingsDataModel.findOne()
    const pairingData = await pairingDataModel.findOne()
    const basicData = await companyModel.findOne()
    const backendUrl = settingsData?.backend_url
    const token = pairingData?.token
    if (!backendUrl || !token) return { ok: false, reason: 'no_backend_url_or_token' }

    const pending = await invoicesModel.findAll({
      where: {
        [Op.or]: [
          { invoice_send: null },
          { invoice_send: { [Op.ne]: 'SEND' } },
        ],
      },
      order: [['id', 'ASC']],
    })
    let pushed = 0
    let failed = 0
    for (const row of pending) {
      const invoiceUuid = row.invoice_uuid
      try {
        const items = await invoiceTransportItemsModel.findAll({ where: { invoice_uuid: invoiceUuid } })
        const groups = await ticketsGroupsModel.findAll({ where: { order_number: row.order_number } })
        const tickets = await ticketsModel.findAll({ where: { order_number: row.order_number } })
        const itemsWithGroups = items.map((it) => {
          const itemJson = it.toJSON()
          itemJson.tickets_group = groups.filter(g => g.item_uuid === itemJson.item_uuid).map(g => g.toJSON())
          return itemJson
        })
        const envelope = {
          basic_data: basicData,
          invoice: row.toJSON(),
          tickets_groups: groups.map(g => g.toJSON()),
          items: itemsWithGroups,
          tickets: tickets.map(t => t.toJSON()),
          // Storno račun nosi karte koje poništava; bez toga bi ponovno
          // slanje ostavilo te karte važećima na poslužitelju.
          ...(row.storno_data ? { storno: row.storno_data } : {}),
          // Zamjena karte — bez ovoga bi stare karte na poslužitelju ostale važeće.
          ...(row.transfer_data ? { transfer: row.transfer_data } : {}),
        }
        const resp = await axios.post(backendUrl + '/terminals/terminal/add_invoices', envelope, {
          headers: { authorization: 'Bearer ' + token },
          timeout: 15000,
        })
        if (resp.status === 200) {
          await invoicesModel.update({ invoice_send: 'SEND' }, { where: { invoice_uuid: invoiceUuid } })
          pushed++
        } else {
          failed++
        }
      } catch (e) {
        failed++
        console.log('syncPendingInvoicesService: invoice', invoiceUuid, 'still pending:', e?.message || e)
      }
    }
    return { ok: true, total: pending.length, pushed, failed }
  } catch (error) {
    console.log('syncPendingInvoicesService error:', error?.message || error)
    return { ok: false, reason: error?.message || 'error' }
  }
}

// ---- Traženje karte po oznaci i storno ------------------------------------
//
// Putnik dolazi s kartom na blagajnu tražiti povrat. Karta može biti vlastita
// ili kupljena u drugoj poslovnici, odnosno na brodu — blagajnik u oba slučaja
// samo upiše oznaku. Pravilo tko smije biti izvor (poslovnica ili pokretna
// blagajna) stoji na poslužitelju, da vrijedi jednako za sve terminale.

// Rok za storno nakon isplovljavanja. Brod je otišao, ali putnik koji je
// zakasnio ili se predomislio ima još pola sata da mu se karta vrati.
const ROK_NAKON_POLASKA_MIN = 30;

// Polazak stiže u više oblika: blagajna i karta pišu "28.08.2026. 10:00",
// poslužitelj zna vratiti i ISO. Bez svođenja na jedan oblik provjera roka
// nikad ne bi prošla.
const parsirajPolazak = (vrijednost) => {
  const s = String(vrijednost || '').trim();
  if (!s) return null;
  const iso = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/.exec(s);
  if (iso) return new Date(+iso[1], +iso[2] - 1, +iso[3], +iso[4], +iso[5]);
  const dmy = /^(\d{1,2})[.\/](\d{1,2})[.\/](\d{4})\.?\s+(\d{1,2}):(\d{2})/.exec(s);
  if (dmy) return new Date(+dmy[3], +dmy[2] - 1, +dmy[1], +dmy[4], +dmy[5]);
  const datum = new Date(s);
  return Number.isNaN(datum.getTime()) ? null : datum;
};

const hhmm = (datum) => String(datum.getHours()).padStart(2, '0') + ':' + String(datum.getMinutes()).padStart(2, '0');

// Ocjena roka. Nepoznat ili neprepoznat polazak ne blokira storno — blagajnik
// tada odlučuje sam, kao i dosad; radije propustiti nego zaustaviti povrat na
// podatku koji se nije dao pročitati. Uz ukljuceno „Slobodno storniranje" rok
// se ne gleda uopce.
const ocijeniRok = (polazakText, slobodno = false) => {
  if (slobodno) return { allowed: true, warning: '', minutes_left: null };
  const polazak = parsirajPolazak(polazakText);
  if (!polazak) return { allowed: true, warning: '', minutes_left: null };
  const sada = new Date();
  const proteklo = Math.floor((sada - polazak) / 60000);
  if (proteklo <= 0) return { allowed: true, warning: '', minutes_left: null };
  const preostalo = ROK_NAKON_POLASKA_MIN - proteklo;
  if (preostalo <= 0) {
    return {
      allowed: false,
      reason: `Rok za storno je istekao — brod je isplovio u ${hhmm(polazak)}, a storno je moguć još ${ROK_NAKON_POLASKA_MIN} min nakon polaska.`,
      minutes_left: 0,
    };
  }
  return {
    allowed: true,
    warning: `Brod je isplovio u ${hhmm(polazak)} — za storno je ostalo još ${preostalo} min.`,
    minutes_left: preostalo,
  };
};

const slobodnoStorniranje = async () =>
  (await systemSettingsDataModel.findOne())?.free_storno === true;

// Polazak po kojem se mjeri rok. Pomaknut polazak vrijedi po novom vremenu
// (actual_departure) — brod koji kasni jos nije isplovio. Ako rute vise nema u
// lokalnom plovidbenom redu, vrijedi vrijeme zapisano na karti.
const polazakZaRok = async (salesRouteUuid, zapisano) => {
  if (salesRouteUuid) {
    const ruta = await salesRoutesDataModel.findOne({ where: { uuid: salesRouteUuid } });
    if (ruta) return ruta.actual_departure || ruta.departure || zapisano;
  }
  return zapisano;
};

const imeOperatera = (user) =>
  [user?.user_name, user?.user_surname].filter(Boolean).join(' ') || user?.user_username || null;

// Blok storna za poslužitelj (Kontrola → Storniranje): koje su karte
// stornirane, postotak i polazak po kojem je uređaj mjerio rok.
const stornoBlok = async (karte, postotak) => {
  const polasci = {};
  for (const k of karte) polasci[k.ticket_uuid] = await polazakZaRok(k.sales_route_uuid, k.ticket_departure);
  return {
    source: 'desk',
    ticket_uuids: karte.map((k) => k.ticket_uuid),
    percentage: Number.isFinite(Number(postotak)) && Number(postotak) > 0 ? Math.min(100, Number(postotak)) : 100,
    polasci,
    storno_at: new Date().toISOString(),
    slobodno_storniranje: await slobodnoStorniranje(),
  };
};

// Pokušaji storna izvan roka — Kontrola → Storniranje. Svaki se najprije
// spremi lokalno, pa pošalje; što ne prođe zbog mreže, ide uz zaostale račune
// (syncPendingInvoicesService). `karte` su lokalne karte ili karta s
// poslužitelja (storno tuđe karte) — polja se čitaju iz oba oblika.
const posaljiPokusajeStorna = async () => {
  try {
    const red = await stornoAttemptsModel.findAll({ order: [['id', 'ASC']] });
    if (!red.length) return;
    const settingsData = await systemSettingsDataModel.findOne();
    const pairingData = await pairingDataModel.findOne();
    if (!settingsData?.backend_url || !pairingData?.token) return;
    for (const zapis of red) {
      try {
        const odgovor = await axios.post(settingsData.backend_url + '/terminals/terminal/storno_attempt', zapis.payload, {
          headers: { authorization: 'Bearer ' + pairingData.token },
          httpsAgent: new https.Agent({ rejectUnauthorized: false }),
          timeout: 15000,
          validateStatus: () => true,
        });
        // 4xx neće proći ni kasnije; ostaje samo ono što je palo na mreži.
        if (odgovor.status < 500) await zapis.destroy();
      } catch (e) {
        break;
      }
    }
  } catch (e) {
    console.log('posaljiPokusajeStorna:', e?.message || e);
  }
};

const prijaviPokusajeIzvanRoka = async (karte, { user = null } = {}) => {
  try {
    if (!karte?.length) return;
    const sada = new Date().toISOString();
    const attempts = [];
    for (const k of karte) {
      const ruta = k.sales_route_uuid || k.route_uuid || null;
      const zapisano = k.ticket_departure || k.departure_planed || k.departure || null;
      attempts.push({
        ticket_uuid: k.ticket_uuid,
        ticket_code: k.ticket_code || null,
        ticket_type_name: k.ticket_type_name || null,
        single_price: k.ticket_single_price ?? k.single_price ?? null,
        line_code: k.line_code || null,
        line_name: k.line_name || null,
        departure_harbor_name: k.ticket_departure_harbor_name || k.departure_harbor_name || null,
        arrival_harbor_name: k.ticket_arrival_harbor_name || k.arrival_harbor_name || null,
        route_uuid: ruta,
        departure_planed: k.ticket_departure_planed || k.departure_planed || null,
        polazak: await polazakZaRok(ruta, zapisano),
        attempted_at: sada,
      });
    }
    await stornoAttemptsModel.create({
      payload: {
        source: 'desk',
        operator: imeOperatera(user),
        slobodno_storniranje: await slobodnoStorniranje(),
        attempts,
      },
    });
    posaljiPokusajeStorna().catch(() => {});
  } catch (e) {
    console.log('prijaviPokusajeIzvanRoka:', e?.message || e);
  }
};

// Je li koja karta validirana očitanjem na ukrcaju — zna samo poslužitelj,
// jer blagajna karte ne očitava (njezina validacija je automatska pri prodaji
// i ne sprječava storno). Poslužitelj odbijeni pokušaj sam upisuje u Kontrolu.
// Bez veze storno prolazi: bolje propustiti nego zaustaviti blagajnu.
const provjeriValidacijuNaPosluzitelju = async (karte, { operator = null, percentage = null } = {}) => {
  try {
    const uuids = karte.map((k) => k.ticket_uuid).filter(Boolean);
    if (!uuids.length) return { allowed: true };
    const settingsData = await systemSettingsDataModel.findOne();
    const pairingData = await pairingDataModel.findOne();
    if (!settingsData?.backend_url || !pairingData?.token) return { allowed: true };
    const blok = await stornoBlok(karte, percentage);
    const odgovor = await axios.post(settingsData.backend_url + '/terminals/terminal/storno_check', {
      ticket_uuids: uuids,
      source: 'desk',
      operator,
      attempted_at: blok.storno_at,
      polasci: blok.polasci,
      percentage,
      slobodno_storniranje: blok.slobodno_storniranje,
    }, {
      headers: { authorization: 'Bearer ' + pairingData.token },
      httpsAgent: new https.Agent({ rejectUnauthorized: false }),
      timeout: 10000,
      validateStatus: () => true,
    });
    const podaci = odgovor.data?.data ?? odgovor.data ?? {};
    if (odgovor.status === 200 && podaci.allowed === false) {
      return { allowed: false, reason: podaci.message || 'Karta je validirana na ukrcaju — storno nije moguć.' };
    }
    return { allowed: true };
  } catch (e) {
    console.log('storno_check nije uspio (offline?):', e?.message || e);
    return { allowed: true };
  }
};

// Smije li se karta ili racun stornirati: rok s obzirom na vrijeme polaska i
// validacija na ukrcaju. Zove se prije odabira postotka i kartičnog povrata
// (sučelje), i još jednom u samom stornu, jer između ta dva trenutka rok može
// isteći.
// Racun se ne smije stornirati cim je ijedna njegova jos aktivna karta izvan
// roka ili validirana — takva karta se ne vraca, a ostale se mogu stornirati
// pojedinacno.
const provjeriRokStornaService = async ({ ticket_uuid = null, invoice_uuid = null, user = null } = {}) => {
  const slobodno = await slobodnoStorniranje();

  let karte = [];
  if (ticket_uuid) {
    const karta = await ticketsModel.findOne({ where: { ticket_uuid } });
    if (karta) karte = [karta.toJSON()];
  } else if (invoice_uuid) {
    const racun = await invoicesModel.findOne({ where: { invoice_uuid } });
    if (racun) {
      karte = (await ticketsModel.findAll({ where: { order_number: racun.order_number } }))
        .map((k) => k.toJSON())
        .filter((k) => !(k.ticket_status === 'CANCELED' || k.ticket_is_canceled || k.ticket_deactivate));
    }
  }

  let upozorenje = '';
  let prvaOdbijena = null;
  const izvanRoka = [];
  for (const karta of karte) {
    const rok = ocijeniRok(await polazakZaRok(karta.sales_route_uuid, karta.ticket_departure), slobodno);
    if (!rok.allowed) {
      izvanRoka.push(karta);
      if (!prvaOdbijena) prvaOdbijena = { karta, rok };
      continue;
    }
    if (rok.warning && !upozorenje) upozorenje = rok.warning;
  }
  if (prvaOdbijena) {
    // Pokušaj ide u Kontrolu — za račun sve njegove karte izvan roka.
    await prijaviPokusajeIzvanRoka(izvanRoka, { user });
    const { karta, rok } = prvaOdbijena;
    return {
      allowed: false,
      reason: invoice_uuid ? `Karta ${karta.ticket_code}: ${rok.reason}` : rok.reason,
      warning: '',
    };
  }
  // Validacija vrijedi i uz „Slobodno storniranje" — ono ukida samo rok.
  const validacija = await provjeriValidacijuNaPosluzitelju(karte, { operator: imeOperatera(user) });
  if (!validacija.allowed) return { allowed: false, reason: validacija.reason, warning: '' };
  return { allowed: true, reason: '', warning: upozorenje };
};

// Jedinstven prikaz karte, bez obzira dolazi li iz lokalne baze ili s
// poslužitelja — sučelje tako ne mora znati odakle je karta.
const prikazKarte = (karta, lokalna) => (lokalna ? {
  code: karta.ticket_code,
  type: karta.ticket_type_name,
  line: karta.line_name,
  from: karta.ticket_departure_harbor_name,
  to: karta.ticket_arrival_harbor_name,
  departure: karta.ticket_departure,
  price: Number(karta.ticket_single_price) || 0,
  status: karta.ticket_status,
} : {
  code: karta.ticket_code,
  type: karta.ticket_type_name,
  line: karta.line_name,
  from: karta.departure_harbor_name,
  to: karta.arrival_harbor_name,
  departure: karta.departure_planed,
  price: Number(karta.single_price) || 0,
  status: karta.status,
});

// Na ispisu se iza broja karte (12 znakova) dopisuju tri znaka oznake
// originala/kopije. Blagajnik zna prepisati sve što vidi, pa se traži prvo
// točno upisano (karte iz starog sustava i partnerske imaju drugi format), a
// ako nema — samo prvih 12 znakova.
const oznakeZaTrazenje = (upisano) => {
  const o = String(upisano || '').replace(/\s+/g, '').trim();
  if (!o) return [];
  return o.length > BROJ_KARTE_DULJINA ? [o, o.slice(0, BROJ_KARTE_DULJINA)] : [o];
};

const lookupExternalTicketService = async (ticketCode) => {
  try {
    const oznake = oznakeZaTrazenje(ticketCode);
    if (!oznake.length) return { ok: false, reason: 'Upiši oznaku karte.' };
    let oznaka = oznake[0];

    // Vlastita karta se ne šalje natrag na traženje — nudi se odmah, samo se
    // stornira drugim putem: ondje su i račun i stavke, pa storno ispravlja
    // izvorni račun umjesto da radi zaseban. Traži se bez razlike velikih i
    // malih slova (SQLite LIKE je za ASCII neosjetljiv na veličinu).
    let lokalna = null;
    for (const o of oznake) {
      lokalna = await ticketsModel.findOne({ where: { ticket_code: { [Op.like]: o } } });
      if (lokalna) { oznaka = o; break; }
    }
    if (lokalna) {
      const karta = lokalna.toJSON();
      const stornirana = karta.ticket_status === 'CANCELED' || !!karta.ticket_is_canceled || !!karta.ticket_deactivate;
      // Validirana karta je iskorištena — putnik je ukrcan, vožnja mu je
      // pružena, pa nema što vratiti. Blagajnina validacija je automatska pri
      // prodaji i ne znači ukrcaj; ukrcaj (očitanje) zna samo poslužitelj.
      let rok = stornirana
        ? { allowed: false, reason: 'Karta je već stornirana.', minutes_left: 0 }
        : ocijeniRok(
            await polazakZaRok(karta.sales_route_uuid, karta.ticket_departure),
            await slobodnoStorniranje(),
          );
      if (rok.allowed) {
        const validacija = await provjeriValidacijuNaPosluzitelju([karta]);
        if (!validacija.allowed) rok = { allowed: false, reason: validacija.reason, minutes_left: 0 };
      } else if (!stornirana) {
        await prijaviPokusajeIzvanRoka([karta]);
      }
      // Kartično plaćanje na ovoj blagajni ima i povrat na karticu preko POS
      // terminala, a to ide samo kroz popis karata — ovdje bi novac bio vraćen
      // samo na papiru.
      const racun = await invoicesModel.findOne({ where: { order_number: karta.order_number } });
      const karticno = !!racun?.payment_data?.tid;
      return {
        ok: true,
        local: true,
        ticket: karta,
        display: prikazKarte(karta, true),
        business_premise: {
          name: racun?.invoice_business_premise_name || '',
          type_name: 'ova blagajna',
        },
        card_payment: karticno,
        allowed: rok.allowed && !karticno,
        reason: karticno
          ? 'Karta je plaćena karticom na ovoj blagajni — storniraj je iz popisa ispod, da povrat ode i na karticu.'
          : (rok.reason || ''),
        warning: rok.warning || '',
        minutes_left: rok.minutes_left,
      };
    }

    const settingsData = await systemSettingsDataModel.findOne();
    const pairingData = await pairingDataModel.findOne();
    const backendUrl = settingsData?.backend_url;
    if (!backendUrl) return { ok: false, reason: 'Backend nije postavljen u postavkama.' };

    let odgovor = null;
    let podaci = {};
    for (const o of oznake) {
      odgovor = await axios.get(backendUrl + '/terminals/terminal/external_ticket', {
        params: { ticket_code: o },
        headers: { authorization: 'Bearer ' + pairingData?.token },
        httpsAgent: new https.Agent({ rejectUnauthorized: false }),
        timeout: 20000,
        validateStatus: () => true,
      });
      if (odgovor.status !== 200) {
        const poruka = odgovor.data?.data?.message || odgovor.data?.message || ('HTTP ' + odgovor.status);
        return { ok: false, reason: poruka };
      }
      podaci = odgovor.data?.data ?? odgovor.data ?? {};
      if (podaci.found) break;
    }
    if (!podaci.found) {
      return { ok: false, reason: podaci.message || 'Karta s tom oznakom ne postoji.' };
    }
    // Rok se računa ovdje, a ne na poslužitelju, jer se mjeri prema satu
    // blagajne — to je vrijeme koje blagajnik i putnik gledaju.
    const rok = podaci.allowed
      ? ocijeniRok(
          await polazakZaRok(podaci.ticket?.sales_route_uuid, podaci.ticket?.departure_planed),
          settingsData?.free_storno === true,
        )
      : { allowed: false };
    if (podaci.allowed && !rok.allowed && podaci.ticket?.ticket_uuid) {
      await prijaviPokusajeIzvanRoka([podaci.ticket]);
    }
    return {
      ok: true,
      local: false,
      ticket: podaci.ticket,
      display: prikazKarte(podaci.ticket, false),
      business_premise: podaci.business_premise,
      // Ostale karte iste kupnje (za zamjenu više karata odjednom).
      kupnja: (podaci.kupnja || []).map((k) => ({
        ticket: k.ticket,
        display: prikazKarte(k.ticket, false),
        server_allowed: !!k.allowed,
        reason: k.reason || '',
      })),
      allowed: !!podaci.allowed && rok.allowed,
      reason: podaci.reason || rok.reason || '',
      warning: rok.warning || '',
      minutes_left: rok.minutes_left ?? null,
    };
  } catch (error) {
    console.log('lookupExternalTicketService error:', error?.message || error);
    return { ok: false, reason: 'Poslužitelj ne odgovara — karta se ne može provjeriti.' };
  }
};

// Storno takve karte. Za razliku od storna vlastite prodaje, ovaj traži mrežu:
// izvorna karta živi na drugom uređaju, pa se bez poslužitelja ne može ni
// provjeriti je li već vraćena ni označiti storniranom. Zato prvo ide
// poslužitelj, pa tek onda lokalni račun i ispis — ako poslužitelj padne,
// blagajna nije potrošila broj računa niti isplatila novac.
// `dodatne`: ticket_uuid ostalih karata iste kupnje koje se storniraju zajedno
// s pronađenom (jedan storno račun, stavka po karti).
const cancelExternalTicketService = async ({ ticket_code, dodatne = [], user, payment, paymentData, stornoPct }) => {
  try {
    const nalaz = await lookupExternalTicketService(ticket_code);
    if (!nalaz.ok) return { ok: false, error: { message: nalaz.reason } };
    if (nalaz.local) {
      return { ok: false, error: { message: 'Karta je prodana na ovoj blagajni — ide kroz storno vlastite prodaje.' } };
    }
    // Rok se provjerava i ovdje, ne samo pri traženju: između prikaza i
    // potvrde može proći dovoljno vremena da istekne.
    if (!nalaz.allowed) {
      return { ok: false, error: { message: nalaz.reason || 'Ova karta se ne može stornirati na blagajni.' } };
    }
    if (!payment?.uuid) return { ok: false, error: { message: 'Odaberi sredstvo povrata.' } };

    const karta = nalaz.ticket;
    // Ostale odabrane karte iste kupnje — samo one koje je poslužitelj pri
    // traženju ocijenio dopuštenima, i u roku prema satu blagajne.
    const karte = [karta];
    if (Array.isArray(dodatne) && dodatne.length) {
      const slobodnoSt = await slobodnoStorniranje();
      for (const uuid of dodatne) {
        const k = (nalaz.kupnja || []).find((x) => x.ticket?.ticket_uuid === uuid);
        if (!k) return { ok: false, error: { message: 'Odabrana karta nije iz iste kupnje.' } };
        if (!k.server_allowed) return { ok: false, error: { message: `Karta ${k.ticket.ticket_code}: ${k.reason || 'ne može se stornirati'}` } };
        const rokK = ocijeniRok(await polazakZaRok(k.ticket.sales_route_uuid || k.ticket.route_uuid, k.ticket.departure_planed), slobodnoSt);
        if (!rokK.allowed) return { ok: false, error: { message: `Karta ${k.ticket.ticket_code}: ${rokK.reason}` } };
        karte.push(k.ticket);
      }
    }
    const basicData = await companyModel.findOne();
    const settingsData = await systemSettingsDataModel.findOne();
    const pairingData = await pairingDataModel.findOne();
    const backendUrl = settingsData?.backend_url;

    const shiftData = await shiftModel.findOne({
      where: { operater_username: user.user_username, shift_open: true },
      order: [['id', 'DESC']],
    });
    if (!shiftData) {
      return { ok: false, error: { message: `Operater ${user.user_username} nema otvorenu smjenu.` } };
    }

    const postotak = Number.isFinite(Number(stornoPct)) && Number(stornoPct) > 0
      ? Math.min(100, Number(stornoPct))
      : 100;
    const iznosKarte = (k) => +(Number(k.single_price) * (postotak / 100)).toFixed(2);
    const refundPrice = +karte.reduce((z, k) => z + iznosKarte(k), 0).toFixed(2);
    if (!(refundPrice > 0)) {
      return { ok: false, error: { message: 'Iznos povrata je 0 — provjeri postotak i cijenu karte.' } };
    }

    // Storno tuđe karte ide u redovnu (F1) sekvencu ove blagajne. F2 se ovdje
    // ne radi: e-račun traži podatke o kupcu s izvornog računa, a blagajna ih
    // nema — original je izdan na drugom prodajnom mjestu.
    const invoiceYear = new Date().getFullYear();
    const billingDeviceUuid = basicData.billing_device_uuid;
    const invoiceUUID = crypto.randomBytes(16).toString('hex');
    const orderUUID = crypto.randomBytes(16).toString('hex');
    const invoiceNo = await nextInvoiceNoLocal(invoiceYear, billingDeviceUuid, settingsData);
    const invoiceFiskalNo = await nextInvoiceFiskalNoLocal(invoiceYear, billingDeviceUuid, settingsData);
    const invoiceCode = buildInvoiceCode(false, invoiceFiskalNo, basicData.business_premise_fiscal_mark, basicData.billing_device_fiscal_mark);

    // 1) Poslužitelj prvi — on označava izvornu kartu storniranom i zapisuje
    //    storno račun pod brojem koji je blagajna upravo dodijelila.
    if (!backendUrl) return { ok: false, error: { message: 'Backend nije postavljen — storno tuđe karte traži vezu.' } };
    let odgovor;
    try {
      odgovor = await axios.post(backendUrl + '/terminals/terminal/cancel_tickets', {
        ticket_uuids: karte.map((k) => k.ticket_uuid),
        terminal_uuid: billingDeviceUuid,
        payment_method_uuid: payment.uuid,
        percentage: postotak,
        storno_invoice_uuid: invoiceUUID,
        storno_invoice_no: invoiceNo,
        storno_invoice_year: invoiceYear,
        storno_invoice_fiskal_no: invoiceFiskalNo,
        storno_invoice_code: invoiceCode,
        storno_is_f2: false,
        source: 'druga_blagajna',
        operator: imeOperatera(user),
        storno_at: new Date().toISOString(),
        polasci: Object.fromEntries(await Promise.all(karte.map(async (k) =>
          [k.ticket_uuid, await polazakZaRok(k.sales_route_uuid || k.route_uuid, k.departure_planed)]))),
        slobodno_storniranje: await slobodnoStorniranje(),
      }, {
        headers: { authorization: 'Bearer ' + pairingData?.token },
        httpsAgent: new https.Agent({ rejectUnauthorized: false }),
        timeout: 25000,
        validateStatus: () => true,
      });
    } catch (error) {
      return { ok: false, error: { message: 'Poslužitelj ne odgovara — storno nije izvršen.' } };
    }
    if (odgovor.status !== 200) {
      const poruka = odgovor.data?.data?.message || odgovor.data?.message || ('HTTP ' + odgovor.status);
      return { ok: false, error: { message: `Storno nije izvršen — ${poruka}` } };
    }

    // 2) Lokalni storno račun — od ovog trenutka je novac izašao iz blagajne i
    //    mora se vidjeti u smjeni.
    // Stavka po karti; iznosi računa su zbrojevi stavki.
    const r2 = (x) => +Number(x).toFixed(2);
    const groups = [];
    const items = [];
    let vatBase = 0, vat = 0, harborTax = 0;
    for (const k of karte) {
      const iznos = iznosKarte(k);
      const bezLucke = r2(iznos * 0.94);
      const osnovica = r2(bezLucke / 1.25);
      const pdv = r2(bezLucke - osnovica);
      const lucka = r2(iznos - bezLucke);
      vatBase += osnovica; vat += pdv; harborTax += lucka;
      const itemUUID = crypto.randomBytes(16).toString('hex');
      const newGroup = {
        ticket_group_uuid: k.ticket_group_uuid || null,
        ticket_type_name: k.ticket_type_name,
        ticket_type_uuid: k.ticket_type_uuid,
        sales_route_uuid: k.route_uuid,
        single_price: iznos,
        total_price: iznos,
        total_vat_base: osnovica,
        total_vat: pdv,
        total_harbor_tax: lucka,
        shift_uuid: shiftData.shift_uuid,
        order_number: orderUUID,
        item_uuid: itemUUID,
        quantity: -1,
      };
      groups.push(newGroup);
      items.push({
        item_uuid: itemUUID,
        invoice_uuid: invoiceUUID,
        sales_route_uuid: k.route_uuid,
        line_code: k.line_code,
        line_name: k.line_name,
        departure: k.departure_planed,
        departure_harbor_id: k.departure_harbor_id,
        departure_harbor_name: k.departure_harbor_name,
        arrival: k.arrival_planed,
        arrival_harbor_id: k.arrival_harbor_id,
        arrival_harbor_name: k.arrival_harbor_name,
        item_amount: iznos,
        item_vat_base: osnovica,
        item_vat: pdv,
        item_harbor_fee: lucka,
        shift_uuid: shiftData.shift_uuid,
        order_number: orderUUID,
        tickets_group: [newGroup],
      });
    }
    vatBase = r2(vatBase); vat = r2(vat); harborTax = r2(harborTax);
    const invoiceToAdd = {
      invoice_uuid: invoiceUUID,
      invoice_no: invoiceNo,
      invoice_fiskal_no: invoiceFiskalNo,
      invoice_code: invoiceCode,
      fiskal_required: false,
      is_f2: false,
      invoice_year: invoiceYear,
      invoice_date: new Date(),
      invoice_client_uuid: basicData.clinet_uuid,
      invoice_client_name: basicData.client_name,
      invoice_client_address: basicData.client_address,
      invoice_client_postal_code: basicData.client_postal_code,
      invoice_client_town: basicData.client_town,
      invoice_client_country: basicData.client_country,
      invoice_client_oib: basicData.client_legal_id,
      invoice_business_premise_uuid: basicData.business_premise_uuid,
      invoice_business_premise_name: basicData.business_premise_name,
      invoice_business_premise_address: basicData.business_premise_address,
      invoice_business_premise_postal_code: basicData.business_premise_postal_code || '',
      invoice_business_premise_postal_town: basicData.business_premise_town,
      invoice_business_premise_fiscal_mark: basicData.business_premise_fiscal_mark,
      invoice_billing_device_uuid: billingDeviceUuid,
      invoice_billing_device_fiscal_mark: basicData.billing_device_fiscal_mark,
      invoice_is_pay: true,
      invoice_payment_data_uuid: 'keš',
      invoice_ZKI: '',
      invoice_operator_name: user.user_name + ' ' + user.user_surname,
      invoice_operator_id: user.id,
      invoice_operator_uuid: user.user_uuid,
      invoice_operator_mark: user.user_mark,
      invoice_payment_method_uuid: payment.uuid,
      invoice_payment_method_name: payment.name,
      invoice_payment_method_fiscal_mark: payment.payment_type_acr,
      order_number: orderUUID,
      shift_uuid: shiftData.shift_uuid,
      invoice_status: 'canceled',
      invoice_canceled: true,
      invoice_amount: refundPrice * -1,
      invoice_vat_base: vatBase * -1,
      invoice_vat: vat * -1,
      invoice_harbor_tax: harborTax * -1,
      invoice_items: items,
      payment_data: paymentData || {},
      // Trag odakle je karta došla — po ovome se na zaključku odvaja od storna
      // vlastite prodaje.
      storno_source_channel: nalaz.business_premise?.name || '',
      storno_source_type: nalaz.business_premise?.type || '',
      storno_source_ticket_code: karte.map((k) => k.ticket_code).filter(Boolean).join(', '),
      // Račun je već zapisan na poslužitelju kroz cancel_tickets, pa ga sync
      // ne smije gurati ponovno kroz add_invoices.
      invoice_send: 'SEND',
    };

    await invoicesModel.create(invoiceToAdd);
    await invoiceTransportItemsModel.bulkCreate(items);
    await ticketsGroupsModel.bulkCreate(groups);

    // 3) Ispis storno računa. Neuspjeh printera ne poništava storno — novac je
    //    vraćen, a račun se uvijek može ponovno ispisati iz popisa.
    let printed = false;
    try {
      printed = await cancelInvoicePrint({
        basic_data: basicData,
        invoice: invoiceToAdd,
        tickets_groups: groups,
        items,
      });
    } catch (printErr) {
      console.log('cancelExternalTicketService ispis nije uspio:', printErr?.message || printErr);
    }

    return {
      ok: true,
      printed,
      invoice: invoiceToAdd,
      refund_amount: refundPrice,
      source: nalaz.business_premise,
      ticket_code: karte.map((k) => k.ticket_code).filter(Boolean).join(', '),
      count: karte.length,
    };
  } catch (error) {
    console.log('cancelExternalTicketService error:', error?.message || error);
    return { ok: false, error: { message: error?.message || 'Storno nije izvršen.' } };
  }
};

// Zamjena karte — karte iste kupnje s ove blagajne (aktivne, bez dodatnih
// karata). Bez provjera: provjeravaju se tek odabrane (provjeriZamjenuService),
// da se u Kontrolu ne upisuju "pokušaji" za karte koje nitko nije birao.
const kupnjaZaZamjenuService = async ({ ticket_uuid }) => {
  try {
    const karta = await ticketsModel.findOne({ where: { ticket_uuid } });
    if (!karta) return { ok: false, reason: 'Karta nije pronađena.' };
    const sve = await ticketsModel.findAll({ where: { order_number: karta.order_number } });
    const karte = sve
      .map((t) => t.toJSON())
      .filter((t) => !(t.ticket_status === 'CANCELED' || t.ticket_is_canceled || t.ticket_deactivate) && !t.is_extra)
      .map((t) => ({ ticket: t, display: prikazKarte(t, true) }));
    return { ok: true, karte };
  } catch (error) {
    console.log('kupnjaZaZamjenuService error:', error?.message || error);
    return { ok: false, reason: error?.message || 'Greška' };
  }
};

// Provjera odabranih karata za zamjenu: rok i ukrcaj, kao za storno. Karta s
// ove blagajne ide kroz provjeriRokStornaService (rok + ukrcaj na poslužitelju);
// karta s druge blagajne je ukrcaj/storno već dobila od poslužitelja
// (server_allowed), ovdje se mjeri samo rok prema satu blagajne.
const provjeriZamjenuService = async ({ karte = [], user = null } = {}) => {
  const slobodno = await slobodnoStorniranje();
  const ishodi = [];
  for (const k of karte) {
    try {
      if (k.lokalna) {
        const r = await provjeriRokStornaService({ ticket_uuid: k.ticket_uuid, user });
        ishodi.push({ ticket_uuid: k.ticket_uuid, allowed: !!r.allowed, reason: r.reason || '' });
      } else if (!k.server_allowed) {
        ishodi.push({ ticket_uuid: k.ticket_uuid, allowed: false, reason: k.reason || 'Karta se ne može mijenjati.' });
      } else {
        const rok = ocijeniRok(await polazakZaRok(k.sales_route_uuid, k.departure_planed), slobodno);
        ishodi.push({ ticket_uuid: k.ticket_uuid, allowed: !!rok.allowed, reason: rok.reason || '' });
      }
    } catch (e) {
      ishodi.push({ ticket_uuid: k.ticket_uuid, allowed: false, reason: e?.message || 'Provjera nije uspjela.' });
    }
  }
  return { ok: true, ishodi };
};

module.exports = {
  syncPendingCopyPrintsService,
  getInvoicesDataService,
  getInvoiceDataService,
  lookupExternalTicketService,
  provjeriRokStornaService,
  kupnjaZaZamjenuService,
  provjeriZamjenuService,
  cancelExternalTicketService,
  getInvoicesDetailsDataService,
  createInvoiceService,
  cancelInvoiceService,
  printInvoiceCopyService,
  printAllTicketsCopyService,
  printTicketCopyService,
  getTicketsDataService,
  cancelTicketService,
  refreshInvoiceF2StatusService,
  refreshPendingF2InvoicesService,
  getNextInvoiceNumbersService,
  syncPendingInvoicesService
}