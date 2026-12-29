const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("api", {
  app: {
    pairingWithBackend: (data) => ipcRenderer.invoke("app:pairingWithBackend", data),
    // Novi OTP za isti TID kad su kredencijali uređaja istekli.
    reauthWithOtp: (otp) => ipcRenderer.invoke("app:reauthWithOtp", otp),
    // Kopija baze, pa brisanje podataka uparenog uređaja.
    unpairDevice: () => ipcRenderer.invoke("app:unpairDevice"),
    getPairingData: () => ipcRenderer.invoke("app:getPairingDataIpc"),
    getSystemSetingsDataService: () => ipcRenderer.invoke("app:getSystemSetingsDataService"),
    setSystemSettingsDataIpc: (data) => ipcRenderer.invoke("app:setSystemSettingsDataIpc", data),
    getDisplayScale: () => ipcRenderer.invoke("app:getDisplayScale"),
    syncBasicBackend: (data) => ipcRenderer.invoke("app:syncBasicDataBackend"),
    syncTransportBackend: (data) => ipcRenderer.invoke("app:syncTransportDataBackend"),
    getShiftsDataIpc: (operaterUsername) => ipcRenderer.invoke("app:getShiftsDataIpc", operaterUsername),
    openShiftsDataIpc: (data) => ipcRenderer.invoke("app:openShiftsDataIpc", data),
    summaryShiftsDataIpc: (data) => ipcRenderer.invoke("app:summaryShiftsDataIpc", data),
    reprintShiftIpc: (shiftUuid) => ipcRenderer.invoke("app:reprintShiftIpc", shiftUuid),
    closeShiftsDataIpc: (data) => ipcRenderer.invoke("app:closeShiftsDataIpc", data),
    getLocalBasicDataIpc: () => ipcRenderer.invoke("app:getLocalBasicDataIpc"),
    getLocalTransportDataIpc: () => ipcRenderer.invoke("app:getLocalTransportDataIpc"),
    getOnlineBookingDataIPC: (data) => ipcRenderer.invoke("app:getOnlineBookingDataIPC",data),
    checkIslandCardIPC: (data) => ipcRenderer.invoke("app:checkIslandCardIPC", data),
    sudregLookup: (oib) => ipcRenderer.invoke("app:sudregLookup", oib),
    getBuyersIPC: (params) => ipcRenderer.invoke("app:getBuyersIPC", params),
    getAddressbook: () => ipcRenderer.invoke("app:getAddressbook"),
    cardPaymentIPC: (data) => ipcRenderer.invoke("app:cardPaymentIPC",data),
    cancelCardPaymentIPC: () => ipcRenderer.invoke("app:cancelCardPaymentIPC"),
    onPosBusy: (callback) => {
      const handler = (_event, busy, info) => callback(busy, info);
      ipcRenderer.on("app:posBusy", handler);
      return () => ipcRenderer.removeListener("app:posBusy", handler);
    },
    getInvoiceIPC: (data) => ipcRenderer.invoke("app:getInvoiceIPC", data),
    getInvoicesIPC: () => ipcRenderer.invoke("app:getInvoicesIPC"),
    getInvoiceDetailsIPC: (data) => ipcRenderer.invoke("app:getInvoiceDetailsIPC",data),
    createInvoiceIPC: (data) => ipcRenderer.invoke("app:createInvoiceIPC",data),
    cancelInvoiceIPC: (data) => ipcRenderer.invoke("app:cancelInvoiceIPC",data),
    cancelTicketIPC: (data) => ipcRenderer.invoke("app:cancelTicketIPC",data),
    lookupExternalTicketIPC: (ticketCode) => ipcRenderer.invoke("app:lookupExternalTicketIPC", ticketCode),
    cancelExternalTicketIPC: (data) => ipcRenderer.invoke("app:cancelExternalTicketIPC", data),
    checkStornoRokIPC: (data) => ipcRenderer.invoke("app:checkStornoRokIPC", data),
    kupnjaZaZamjenuIPC: (data) => ipcRenderer.invoke("app:kupnjaZaZamjenuIPC", data),
    provjeriZamjenuIPC: (data) => ipcRenderer.invoke("app:provjeriZamjenuIPC", data),
    printInvoiceCopyIPC: (data) => ipcRenderer.invoke("app:printInvoiceCopyIPC",data),
    printAllTicketsCopyIPC: (data) => ipcRenderer.invoke("app:printAllTicketsCopyIPC",data),
    printTicketCopyIPC: (data) => ipcRenderer.invoke("app:printTicketCopyIPC",data),
    readTesseraIPC: (data) => ipcRenderer.invoke("app:readTesseraIPC", data),
    listCardReadersIPC: () => ipcRenderer.invoke("app:listCardReadersIPC"),
    getTicketsIPC: () => ipcRenderer.invoke("app:getTicketsIPC"),
    refreshF2InvoiceStatusIPC: (data) => ipcRenderer.invoke("app:refreshF2InvoiceStatusIPC", data),
    refreshPendingF2StatusesIPC: () => ipcRenderer.invoke("app:refreshPendingF2StatusesIPC"),
    getNextInvoiceNumbersIPC: () => ipcRenderer.invoke("app:getNextInvoiceNumbersIPC"),
    getOperatorSettingsIPC: (username) => ipcRenderer.invoke("app:getOperatorSettingsIPC", username),
    setOperatorSettingsIPC: (data) => ipcRenderer.invoke("app:setOperatorSettingsIPC", data),
    syncPendingInvoicesIPC: () => ipcRenderer.invoke("app:syncPendingInvoicesIPC"),
    syncPendingShiftsIPC: () => ipcRenderer.invoke("app:syncPendingShiftsIPC"),
    // Smjenu u 01:00 zatvara glavni proces, pa renderer o tome mora biti
    // obaviješten — inače bi ekran ostao na prijavljenom operateru čija smjena
    // više ne postoji.
    // Posluzitelj javlja kad se podaci promijene (otkaz ili pomak polaska), pa
    // ih glavni proces tiho povuce — renderer to mora saznati da prikaze nove.
    onDataRefreshed: (callback) => {
      const handler = (_event, payload) => callback(payload);
      ipcRenderer.on("app:dataRefreshed", handler);
      return () => ipcRenderer.removeListener("app:dataRefreshed", handler);
    },
    onShiftAutoClosed: (callback) => {
      const handler = (_event, payload) => callback(payload);
      ipcRenderer.on("app:shiftAutoClosed", handler);
      return () => ipcRenderer.removeListener("app:shiftAutoClosed", handler);
    },
    // Glavni proces javlja kad tiha obnova access tokena ne uspije (nema/istekao
    // refresh token) — renderer tada odjavi operatera; ako je i pairing token
    // mrtav, ekran padne na uparivanje (TID/OTP).
    // Uređaj se ponovno upario sam (spremljeni OTP je još vrijedio).
    onSessionRestored: (callback) => {
      const handler = (_event, payload) => callback(payload);
      ipcRenderer.on("app:sessionRestored", handler);
      return () => ipcRenderer.removeListener("app:sessionRestored", handler);
    },
    onSessionExpired: (callback) => {
      const handler = (_event, payload) => callback(payload);
      ipcRenderer.on("app:sessionExpired", handler);
      return () => ipcRenderer.removeListener("app:sessionExpired", handler);
    },
    // Renderer javlja trenutni ekran (login/pairing/sales) glavnom procesu —
    // automatski update se instalira samo kad app NIJE u prodaji.
    reportStage: (stage) => ipcRenderer.send("app:reportStage", stage),
    // Prava verzija aplikacije (app.getVersion) za prikaz u podnožju.
    getAppVersion: () => ipcRenderer.invoke("app:getVersion"),
    // Javi verziju poslužitelju (heartbeat) — poziva se pri prijavi i zatvaranju
    // smjene, uz ono na startu.
    reportVersion: (username) => ipcRenderer.invoke("app:reportVersion", username),
    // Status automatskog ažuriranja (checking/available/downloading/downloaded/
    // installing/none/error) — renderer prikazuje nenametljivu obavijest.
    // Pravilo nadogradnje s poslužitelja (razina obavijest … kritično).
    getUpdatePolicy: () => ipcRenderer.invoke("app:getUpdatePolicy"),
    checkUpdateNow: () => ipcRenderer.invoke("app:checkUpdateNow"),
    onUpdatePolicy: (callback) => {
      const handler = (_event, payload) => callback(payload);
      ipcRenderer.on("app:updatePolicy", handler);
      return () => ipcRenderer.removeListener("app:updatePolicy", handler);
    },
    onUpdateStatus: (callback) => {
      const handler = (_event, payload) => callback(payload);
      ipcRenderer.on("app:update", handler);
      return () => ipcRenderer.removeListener("app:update", handler);
    },
  },
});
