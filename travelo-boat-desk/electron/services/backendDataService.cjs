const axios = require("axios");
const { pairingDataModel } = require("../db/models/Pairing.cjs");
const { usersModel, companyModel, paymentMethodsModel, stornoPercentagesModel, seopRightDiscountsModel, ticketTypeExtrasModel } = require("../db/models/BasicData.cjs");
const { salesRoutesDataModel, salesRoutePricesDataModel, linesDataModel, harborsDataModel } = require("../db/models/TransportData.cjs");
const { systemSettingsDataModel } = require("../db/models/Settings.cjs");
const { deviceNumberingModel } = require("../db/models/DeviceNumbering.cjs");
const https = require("https");

async function pairingWithBackendService(data) {
  try {
    const settingsData = await systemSettingsDataModel.findOne();
    const backendUrl = settingsData?.backend_url;
    if (!backendUrl) {
      throw new Error('backend_url nije postavljen u Settings — otvori System Settings i unesi gateway URL.');
    }
    console.log('Pairing URL:', backendUrl + "/terminal_auth/login/terminalLogin");
    const response = await axios.post(backendUrl + "/terminal_auth/login/terminalLogin", data, {
      httpsAgent: new https.Agent({ rejectUnauthorized: false }),
    });
  let dataToSend = {};
  console.log('RESPONSE JE ',response)
  // Backend nekad umota odgovor u .data, nekad ne — toleriraj oba oblika, da
  // pronademo token i refresh_token bez obzira na wrap.
  const payload = response?.data?.data ?? response?.data ?? {};
  if (payload.token) {
    const pairingData = {
      isPaired: true,
      tid: data.tid,
      otp: data.otp,
      token: payload.token,
      // Refresh token za tihu obnovu access tokena na 401. Stariji backend ga
      // ne salje — tada ostaje null i tiha obnova jednostavno ne radi.
      refresh_token: payload.refresh_token ?? null,
    };
    dataToSend = pairingData;
    console.log(pairingData);
    await pairingDataModel.truncate();
    await pairingDataModel.create(pairingData);
  } else {
    console.log("else je");
  }
  return dataToSend;
   } catch (error) {
    console.log('ERROR ', error)
    const backendMsg = error?.response?.data?.msg || error?.response?.data?.message;
    const status = error?.response?.status;
    if (backendMsg) {
      throw new Error(backendMsg);
    }
    if (status) {
      throw new Error('Pairing greška (HTTP ' + status + ')');
    }
    throw new Error(error?.message || 'Pairing greška — provjeri backend_url i mrežu.');
  }
}


// Ponovna prijava uređaja kad su mu kredencijali istekli: novi OTP za ISTI TID.
// TID se uzima iz baze, ne iz unosa — tako blagajna ne može dobiti token
// nekog drugog uređaja i pomiješati njegove podatke sa svojima. Mijenjaju se
// samo token, refresh token i OTP na postojećem redu; ništa se ne briše.
async function reauthWithOtpService(otp) {
  const otpClean = String(otp || "").trim();
  if (!otpClean) throw new Error("Upiši OTP.");
  const pairing = await pairingDataModel.findOne();
  if (!pairing?.tid) throw new Error("Uređaj nije uparen — potrebno je puno uparivanje s TID-om.");
  const settingsData = await systemSettingsDataModel.findOne();
  const backendUrl = settingsData?.backend_url;
  if (!backendUrl) throw new Error("backend_url nije postavljen u postavkama.");

  let response;
  try {
    response = await axios.post(
      backendUrl + "/terminal_auth/login/terminalLogin",
      { tid: pairing.tid, otp: otpClean, client_acr: "t4b" },
      { httpsAgent: new https.Agent({ rejectUnauthorized: false }), timeout: 20000 }
    );
  } catch (error) {
    const backendMsg = error?.response?.data?.msg || error?.response?.data?.message;
    if (backendMsg) throw new Error(backendMsg);
    if (error?.response?.status) throw new Error("Prijava nije uspjela (HTTP " + error.response.status + ")");
    throw new Error("Poslužitelj nije dostupan — provjeri mrežu i pokušaj ponovno.");
  }
  const payload = response?.data?.data ?? response?.data ?? {};
  if (!payload.token) throw new Error(payload.msg || "OTP nije prihvaćen.");
  await pairingDataModel.update(
    { token: payload.token, refresh_token: payload.refresh_token ?? null, otp: otpClean, isPaired: true },
    { where: { id: pairing.id } }
  );
  return { tid: pairing.tid, token: payload.token };
}

// Uređaj koji je na ovom računalu već radio, pa mu je uparivanje uklonjeno,
// nastavlja numeraciju gdje je stao (vidi unpairingService). Vraća se kao
// početak numeracije u postavkama, a to je donja granica — brojeve koje su
// lokalni računi već prešli ne dira.
async function vratiNumeracijuUredaja(billingDeviceUuid) {
  if (!billingDeviceUuid) return;
  const year = new Date().getFullYear();
  const zapamceno = await deviceNumberingModel.findOne({ where: { billing_device_uuid: billingDeviceUuid, year } });
  if (!zapamceno) return;
  const settings = await systemSettingsDataModel.findOne();
  if (!settings) return;
  const istaGodina = Number(settings.next_invoice_year) === year;
  const veci = (polje) => Math.max(zapamceno[polje], istaGodina ? Number(settings[polje]) || 0 : 0);
  await settings.update({
    next_invoice_no: veci("next_invoice_no"),
    next_invoice_fiskal_no: veci("next_invoice_fiskal_no"),
    next_invoice_year: year,
  });
}

async function syncBasicDataService() {
  try {
    const pairingDAta = await pairingDataModel.findOne();
    const settingsData = await systemSettingsDataModel.findOne()
    const token = pairingDAta.token;
    console.log('B DATA token', token)
    const basicData = await axios.get(settingsData.backend_url +"/terminals/terminal/basic_data",{
      httpsAgent: new https.Agent({ rejectUnauthorized: false }),
      headers: {
        authorization: "Bearer " + token,
      },
    });
    console.log('BASIC DATAAAAAAAAAAA',basicData.data.users)
    if (basicData) {
      // Nepotpun odgovor se ne sprema. Bez ove provjere truncate isprazni
      // operatere, tvrtku i sredstva placanja, a create(undefined) puca —
      // blagajna ostane bez podataka za prodaju.
      if (!basicData.data?.basic_data || !Array.isArray(basicData.data?.users) ||
          !Array.isArray(basicData.data?.payment_method)) {
        throw new Error("Osnovni podaci nisu stigli u cijelosti");
      }
      await usersModel.truncate();
      await usersModel.bulkCreate(basicData.data.users);
      await companyModel.truncate();
      await companyModel.create(basicData.data.basic_data);
      await vratiNumeracijuUredaja(basicData.data.basic_data.billing_device_uuid);
      await paymentMethodsModel.truncate();
      await paymentMethodsModel.bulkCreate(basicData.data.payment_method);
      // Šifarnik postotaka storniranja. Ako ga backend ne pošalje (stariji
      // servis), zadrži zadnje sinkronizirane umjesto da ostane prazno — bez
      // njih blagajnik ne bi mogao stornirati.
      if (Array.isArray(basicData.data.storno_percentages)) {
        await stornoPercentagesModel.truncate();
        await stornoPercentagesModel.bulkCreate(basicData.data.storno_percentages);
      }
      // Popusti po pravu. Prazan popis je valjan odgovor (ured nije upisao
      // nijedan popust), pa se sprema i on — inace bi povuceni popust ostao
      // vrijediti na blagajni.
      if (Array.isArray(basicData.data.seop_right_discounts)) {
        await seopRightDiscountsModel.truncate();
        await seopRightDiscountsModel.bulkCreate(basicData.data.seop_right_discounts);
      }
      // Dodatne karte uz vrstu karte. Stariji poslužitelj ih ne šalje — tada
      // ostaje zadnje sinkronizirano.
      if (Array.isArray(basicData.data.ticket_type_extras)) {
        await ticketTypeExtrasModel.truncate();
        await ticketTypeExtrasModel.bulkCreate(basicData.data.ticket_type_extras);
      }
      const dataToSend = basicData.data;
      return { users: dataToSend.users };
    }
  } catch (error) {
    console.log(error);
    if (error.response?.status) {
      const pairingData = await pairingDataModel.findOne();
      console.log(pairingData);
      const dataToPairing = {
        tid: pairingData.tid,
        otp: pairingData.otp,
        client_acr: "t4b",
      };
      const getPair = await pairingWithBackendService(dataToPairing);
      console.log("pairing status: ");
      console.log(getPair);
      // Spremljeni OTP je jos vrijedio i uredaj je ponovno uparen sam — prozor
      // "kredencijali su istekli" (ako je otvoren) treba se zatvoriti.
      if (getPair?.token) {
        const { BrowserWindow } = require("electron");
        for (const w of BrowserWindow.getAllWindows()) {
          try { w.webContents.send("app:sessionRestored", { token: getPair.token }); } catch { /* prozor se zatvara */ }
        }
      }
    }
    // Greska ide dalje. Dosad se gutala, pa je pozivatelj dobio "proslo je"
    // i prodajni modul je javljao uspjesnu sinkronizaciju iako podaci nisu
    // stigli — a operater je onda cekao izmjene koje nikad nisu dosle.
    throw error;
  }
}

async function syncTransportDataService() {
  try {
    //console.log("SYNC TRANSPORT DATA SERVICE");
    const settingsData = await systemSettingsDataModel.findOne()
    const pairingDAta = await pairingDataModel.findOne();
    const token = pairingDAta.token;
    console.log('TR DATA token', token)
    const transportData = await axios.get(settingsData.backend_url + "/terminals/terminal/transport_data",{
  httpsAgent: new https.Agent({ rejectUnauthorized: false }),
      headers: {
        authorization: "Bearer " + token,
      },
    });
    console.log("SYNC TRANSPORT DATA SERVICE", transportData.data.lines);
    if (transportData) {
      const salesRoutesData = transportData.data.sales_routes;
      const priceData = transportData.data.trips_prices;
      const harborsData = transportData.data.harbors;
      const linesData = transportData.data.lines;

      // Nepotpun odgovor se ne sprema. Bez ove provjere bi truncate ispraznio
      // plovidbeni red, a bulkCreate(undefined) puknuo — blagajna bi ostala bez
      // ijednog polaska do sljedeceg uspjesnog syncanja.
      if (!Array.isArray(salesRoutesData) || !Array.isArray(linesData) ||
          !Array.isArray(priceData) || !Array.isArray(harborsData)) {
        throw new Error("Plovidbeni red nije stigao u cijelosti");
      }

      await salesRoutesDataModel.truncate();
      await salesRoutesDataModel.bulkCreate(salesRoutesData);
      await salesRoutePricesDataModel.truncate();
      await salesRoutePricesDataModel.bulkCreate(priceData);
      await linesDataModel.truncate();
      await linesDataModel.bulkCreate(linesData);
      await harborsDataModel.truncate();
      await harborsDataModel.bulkCreate(harborsData);

      return transportData.data.data;
    }
  } catch (error) {
    console.log(error);
    // Isto kao kod osnovnih podataka: neuspjeh mora doci do prodajnog modula,
    // da sinkronizacija ne javlja uspjeh kad plovidbeni red nije osvjezen.
    throw error;
  }
}

module.exports = { 
    pairingWithBackendService,
    reauthWithOtpService,
    syncBasicDataService,
    syncTransportDataService
};