const { ipcMain, BrowserWindow } = require("electron");
const { getPolicy: getUpdatePolicy } = require("../services/updatePolicyService.cjs");
const { getInitialDataService } = require("../services/initialDataService.cjs");
const { getPairingDataService } = require("../services/pairingDataService.cjs");
const { pairingWithBackendService, reauthWithOtpService, syncBasicDataService, syncTransportDataService } = require("../services/backendDataService.cjs");
const { unpairDeviceService } = require("../services/unpairingService.cjs");
const { getLocalBasicDataService, getLocalTransportDataService } = require("../services/localDataService.cjs");
const { getBookingDataService } = require("../services/bookingDataService.cjs");
const { checkIslandCardService } = require("../services/islandCardService.cjs");
const { lookupSudreg } = require("../services/sudregService.cjs");
const { getAddressbook } = require("../services/addressbookService.cjs");
const { getShiftsDataService, openNewShiftService, closeShiftService, shiftSummaryService, reprintShiftService, syncPendingShiftsService } = require("../services/shiftsDataService.cjs");
const { createInvoiceService, getInvoicesDataService, cancelInvoiceService, getInvoicesDetailsDataService, printInvoiceCopyService, printAllTicketsCopyService, getTicketsDataService, printTicketCopyService, getInvoiceDataService, cancelTicketService, refreshInvoiceF2StatusService, refreshPendingF2InvoicesService, getNextInvoiceNumbersService, syncPendingInvoicesService, lookupExternalTicketService, cancelExternalTicketService, provjeriRokStornaService, kupnjaZaZamjenuService, provjeriZamjenuService } = require("../services/invoiceDataService.cjs");
const { getBuyersDataService } = require("../services/buyersDataService.cjs");
const { otpPaymentHandler, cancelCardPaymentHandler, onPosBusyChange } = require("../helpers/paymentHelpers/otpPaymentHelper.cjs");
const { setSystemSetingsDataService, getSystemSetingsDataService } = require("../services/systemSettingsDataService.cjs");
const { ucitajPostavku: ucitajVelicinuPrikaza, getDisplayScale } = require("../services/displayScaleService.cjs");
const { runTesseraCli } = require("../helpers/cardReaderHelpers/subsidisedCardReader.cjs");
const { getOperatorSettingsService, setOperatorSettingsService } = require("../services/operatorSettingsDataService.cjs");

function ok(data) {
  return { ok: true, data };
}
function fail(message, details) {
  return { ok: false, error: { message, details } };
}
function registerAppIpc() {
 ipcMain.handle("app:pairingWithBackend", async (_event, pairingValues) => {
  try {
    const data = await pairingWithBackendService(pairingValues);
    return ok(data);
  } catch (e) {
    return fail("Pairing failed", e?.stack || String(e));
  }
});
  // Kredencijali uređaja istekli: novi OTP za isti TID (vidi reauthWithOtpService).
  // Nakon uspjeha odmah se povuku osnovni podaci i plovidbeni red te pošalje sve
  // što je čekalo, a ekran prodaje dobije javljanje da učita svježe podatke.
  ipcMain.handle("app:reauthWithOtp", async (_event, otp) => {
    try {
      const data = await reauthWithOtpService(otp);
      (async () => {
        await syncBasicDataService().catch((e) => console.log("reauth: osnovni podaci", e?.message || e));
        await syncTransportDataService().catch((e) => console.log("reauth: plovidbeni red", e?.message || e));
        await syncPendingInvoicesService().catch(() => {});
        await syncPendingShiftsService().catch(() => {});
        for (const w of BrowserWindow.getAllWindows()) {
          try { w.webContents.send("app:dataRefreshed", { razlog: "reauth" }); } catch { /* prozor se zatvara */ }
        }
      })();
      return ok(data);
    } catch (e) {
      return fail(e?.message || "Prijava nije uspjela", e?.stack || String(e));
    }
  });
  // Uklanjanje uparivanja; poruka greške ide operateru takva kakva je.
  ipcMain.handle("app:unpairDevice", async () => {
    try {
      const data = await unpairDeviceService();
      return ok(data);
    } catch (e) {
      return fail(e?.message || "Uparivanje nije uklonjeno.", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:getPairingDataIpc", async () => {
    try {
      const data = await getPairingDataService();
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:getSystemSettingsDataIpc", async () => {
    try {
      const data = await getSystemSetingsDataService();
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:setSystemSettingsDataIpc", async (_event, in_data) => {
    try {
      const data = await setSystemSetingsDataService(in_data);
      await ucitajVelicinuPrikaza();
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:getDisplayScale", () => getDisplayScale());
  ipcMain.handle("app:syncBasicDataBackend", async () => {
    try {
      const data = await syncBasicDataService();
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:syncTransportDataBackend", async () => {
    try {
      const data = await syncTransportDataService();
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:getShiftsDataIpc", async (_event, operaterUsername) => {
    try {
      const data = await getShiftsDataService(operaterUsername);
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:openShiftsDataIpc", async (_event, in_data) => {
    try {
      const data = await openNewShiftService(in_data);
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:closeShiftsDataIpc", async (_event, in_data) => {
    try {
      const data = await closeShiftService(in_data);
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:summaryShiftsDataIpc", async (_event, in_data) => {
    try {
      const data = await shiftSummaryService(in_data);
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:reprintShiftIpc", async (_event, shiftUuid) => {
    try {
      const data = await reprintShiftService(shiftUuid);
      return ok(data);
    } catch (e) {
      return fail("Failed to reprint shift report", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:getLocalBasicDataIpc", async () => {
    try {
      const data = await getLocalBasicDataService();
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:getLocalTransportDataIpc", async () => {
    try {
      const data = await getLocalTransportDataService();
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:getOnlineBookingDataIPC", async (_event, bookingData) => {
    try {
      const data = await getBookingDataService(bookingData);
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  // Provjera otocnog prava upisom broja iskaznice ili OIB-a, kad se cip ne da
  // procitati. Greska se vraca kao poruka, ne kao pad — blagajnik treba znati
  // sto se dogodilo i moci nastaviti redovnom prodajom.
  ipcMain.handle("app:checkIslandCardIPC", async (_event, in_data) => {
    try {
      const data = await checkIslandCardService(in_data);
      return ok(data);
    } catch (e) {
      return fail("Provjera otocne iskaznice nije uspjela", e?.message || String(e));
    }
  });
  // Dohvat podataka o kupcu iz Sudskog registra po OIB-u pri unosu novog R1
  // kupca. Greska se vraca kao poruka, ne kao pad — blagajnik nastavi rucnim
  // unosom.
  ipcMain.handle("app:sudregLookup", async (_event, oib) => {
    try {
      return ok(await lookupSudreg(oib));
    } catch (e) {
      return fail("Provjera OIB-a u Sudskom registru nije uspjela", e?.message || String(e));
    }
  });
  // Centralni adresar R1 kupaca s poslužitelja. Greska se vraca kao poruka, ne
  // kao pad — modal prikaze upozorenje, a blagajnik moze unijeti kupca rucno.
  ipcMain.handle("app:getAddressbook", async () => {
    try {
      return ok(await getAddressbook());
    } catch (e) {
      return fail("Dohvat adresara nije uspio", e?.message || String(e));
    }
  });
  // Dok terminal obrađuje transakciju, loading ekran nudi "Odustani".
  onPosBusyChange((busy, info) => {
    for (const w of BrowserWindow.getAllWindows()) {
      try { w.webContents.send("app:posBusy", busy, info); } catch { /* prozor se zatvara */ }
    }
  });
  ipcMain.handle("app:cancelCardPaymentIPC", async () => {
    try {
      return ok(await cancelCardPaymentHandler());
    } catch (e) {
      return fail("Prekid transakcije nije uspio", e?.message || String(e));
    }
  });
  ipcMain.handle("app:cardPaymentIPC", async (_event, in_data) => {
    try {
      const data = await otpPaymentHandler(in_data);
      return ok(data);
    } catch (e) {
      console.error("cardPaymentIPC:", e);
      return fail("Kartično plaćanje nije uspjelo", e?.message || String(e));
    }
  });
  ipcMain.handle("app:getInvoicesIPC", async () => {
    try {
      const data = await getInvoicesDataService();
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:getInvoiceIPC", async (_event, in_data) => {
    try {
      const data = await getInvoiceDataService(in_data);
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:getInvoiceDetailsIPC", async (_event, in_data) => {
    try {
      const data = await getInvoicesDetailsDataService(in_data);
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:printInvoiceCopyIPC", async (_event, in_data) => {
    try {
      const data = await printInvoiceCopyService(in_data);
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:printAllTicketsCopyIPC", async (_event, in_data) => {
    try {
      const data = await printAllTicketsCopyService(in_data);
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:printTicketCopyIPC", async (_event, in_data) => {
    try {
      const data = await printTicketCopyService(in_data);
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:getBuyersIPC", async (_event, params) => {
    try {
      const data = await getBuyersDataService(params || {});
      return ok(data);
    } catch (e) {
      return fail("Failed to load buyers", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:createInvoiceIPC", async (_event, in_data) => {
    try {
      // Kritična nadogradnja: nova prodaja stoji dok se blagajna ne nadogradi
      // (renderer to provjerava i prije kartične naplate; ovo je zadnja brana).
      const pravilo = getUpdatePolicy();
      if (pravilo?.level === "kriticno") {
        return { ok: false, error: { message: `Prodaja je zaustavljena: potrebna je nadogradnja na verziju ${pravilo.latest_version}. Odjavite se da se instalira.` } };
      }
      const data = await createInvoiceService(in_data);
      if (data && data.ok === false) return data;
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:cancelInvoiceIPC", async (_event, in_data) => {
    try {
      const data = await cancelInvoiceService(in_data);
      // Servis odbijanje vraća kao { ok:false, error } — prosljeđuje se kakvo
      // jest, da ga sučelje prepozna (inače bi bilo zamotano u ok()).
      if (data && data.ok === false) return data;
      return ok(data);
    } catch (e) {
      console.error("cancelInvoiceIPC:", e);
      return fail(e?.message || "Storno nije uspio", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:cancelTicketIPC", async (_event, in_data) => {
    try {
      const data = await cancelTicketService(in_data);
      // Servis odbijanje vraća kao { ok:false, error } — prosljeđuje se kakvo
      // jest, da ga sučelje prepozna (inače bi bilo zamotano u ok()).
      if (data && data.ok === false) return data;
      return ok(data);
    } catch (e) {
      console.error("cancelTicketIPC:", e);
      return fail(e?.message || "Storno karte nije uspio", e?.stack || String(e));
    }
  });
  // Karta prodana na drugom prodajnom mjestu: prvo traženje po oznaci, pa
  // storno. Odvojeni su jer blagajnik prvo mora vidjeti što je našao.
  ipcMain.handle("app:lookupExternalTicketIPC", async (_event, ticketCode) => {
    try {
      const data = await lookupExternalTicketService(ticketCode);
      return ok(data);
    } catch (e) {
      return fail("Traženje karte nije uspjelo", e?.stack || String(e));
    }
  });
  // Rok za storno s obzirom na polazak — pita se prije odabira postotka i
  // kartičnog povrata, da novac ne ode na karticu za storno koji ne prolazi.
  // Zamjena karte: karte iste kupnje i provjera odabranih.
  ipcMain.handle("app:kupnjaZaZamjenuIPC", async (_event, in_data) => {
    try {
      return ok(await kupnjaZaZamjenuService(in_data));
    } catch (e) {
      return fail("Karte kupnje nisu dohvaćene", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:provjeriZamjenuIPC", async (_event, in_data) => {
    try {
      return ok(await provjeriZamjenuService(in_data));
    } catch (e) {
      return fail("Provjera zamjene nije uspjela", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:checkStornoRokIPC", async (_event, in_data) => {
    try {
      const data = await provjeriRokStornaService(in_data);
      return ok(data);
    } catch (e) {
      return fail("Provjera roka za storno nije uspjela", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:cancelExternalTicketIPC", async (_event, in_data) => {
    try {
      const data = await cancelExternalTicketService(in_data);
      return ok(data);
    } catch (e) {
      return fail("Storno nije izvršen", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:getTicketsIPC", async () => {
    try {
      const data = await getTicketsDataService();
      return ok(data);
    } catch (e) {
      return fail("Failed to load initial data", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:refreshF2InvoiceStatusIPC", async (_event, invoiceUuid) => {
    try {
      const data = await refreshInvoiceF2StatusService(invoiceUuid);
      return ok(data);
    } catch (e) {
      return fail("Failed to refresh F2 status", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:getOperatorSettingsIPC", async (_event, operaterUsername) => {
    try {
      const data = await getOperatorSettingsService(operaterUsername);
      return ok(data);
    } catch (e) {
      return fail("Failed to load operator settings", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:setOperatorSettingsIPC", async (_event, in_data) => {
    try {
      const data = await setOperatorSettingsService(in_data || {});
      return ok(data);
    } catch (e) {
      return fail("Failed to save operator settings", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:getNextInvoiceNumbersIPC", async () => {
    try {
      const data = await getNextInvoiceNumbersService();
      return ok(data);
    } catch (e) {
      return fail("Failed to read next invoice numbers", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:refreshPendingF2StatusesIPC", async () => {
    try {
      const data = await refreshPendingF2InvoicesService();
      return ok(data);
    } catch (e) {
      return fail("Failed to refresh pending F2 statuses", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:syncPendingShiftsIPC", async () => {
    try {
      const data = await syncPendingShiftsService();
      return ok(data);
    } catch (e) {
      return fail("Failed to sync pending shifts", e?.stack || String(e));
    }
  });
  ipcMain.handle("app:syncPendingInvoicesIPC", async () => {
    try {
      const data = await syncPendingInvoicesService();
      return ok(data);
    } catch (e) {
      return fail("Failed to sync pending invoices", e?.stack || String(e));
    }
  });
  // Popis PC/SC citaca spojenih na racunalo. Naziv citaca se dosad upisivao
  // rukom, tocno onako kako ga vidi sustav — jedno slovo krivo i citanje kartice
  // tiho ne radi.
  ipcMain.handle("app:listCardReadersIPC", async () => {
    try {
      const data = await runTesseraCli(["list-readers"], 8000);
      return { ok: true, readers: Array.isArray(data?.readers) ? data.readers : [] };
    } catch (e) {
      return { ok: false, readers: [], error: e instanceof Error ? e.message : String(e) };
    }
  });

  ipcMain.handle("app:readTesseraIPC", async (_event, in_data) => {
  try {
    const args = ["read", "--reader", in_data];
    const data = await runTesseraCli(args);
    return { ok: true, data };
  } catch (e) {
    return {
      ok: false,
      stage: "TesseraCLI",
      error: e instanceof Error
        ? e.message
        : typeof e === "string"
          ? e
          : JSON.stringify(e)
    };
  }
});
}

module.exports = { registerAppIpc };