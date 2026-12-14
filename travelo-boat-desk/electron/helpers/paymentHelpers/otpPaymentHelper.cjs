const { SerialPort } = require("serialport");
const { app } = require("electron");
const fs = require("fs");
const path = require("path");
const { systemSettingsDataModel } = require("../../db/models/Settings.cjs");
   

//
// CONFIG — COM port se čita iz Settings (system_settings.pos_port).
//
const BAUDRATE = 9600;
const ACK = 0x06;
const NAK = 0x15;
const STX = 0x02;
const ETX = 0x03;
const FS = 0x1C;

// Brojač sekvence za EFTPOS. Kao i baza, ne smije stajati u instalacijskom
// direktoriju — NSIS ga pri nadogradnji očisti, pa bi se sekvenca vratila na 1.
// Zatečena datoteka se jednom preseli u userData.
const SEQ_FILE = path.join(app.getPath("userData"), "seq.json");
const LEGACY_SEQ_FILE = path.resolve("./seq.json");
if (!fs.existsSync(SEQ_FILE) && fs.existsSync(LEGACY_SEQ_FILE)) {
    try {
        fs.mkdirSync(path.dirname(SEQ_FILE), { recursive: true });
        fs.copyFileSync(LEGACY_SEQ_FILE, SEQ_FILE);
        console.log("seq.json preseljen:", LEGACY_SEQ_FILE, "->", SEQ_FILE);
    } catch (e) {
        console.log("seq.json preseljenje nije uspjelo:", e?.message || e);
    }
}
const ACK_TIMEOUT_MS = 3000;
const MAX_RETRIES = 3;

//
// Helperi
//

function closePosPort() {
  try {
    if (port) {
      port.removeAllListeners()
      if (port.isOpen) port.close(() => {})
    }
  } catch (e) {
    console.error('closePosPort error', e)
  }
}


const computeLRC = (buffer) => {
    let lrc = 0x00;
    for (const b of buffer) lrc ^= b;
    return lrc;
};

const zeroPad = (str, len) => str.toString().padStart(len, "0");

const loadSeq = () => {
    try {
        if (!fs.existsSync(SEQ_FILE)) {
            fs.writeFileSync(SEQ_FILE, JSON.stringify({ seq: 1 }, null, 2));
            return 1;
        }
        const raw = fs.readFileSync(SEQ_FILE, "utf8");
        const obj = JSON.parse(raw);
        return Number(obj.seq) || 1;
    } catch (e) {
        console.warn("Ne mogu učitati seq.json, koristiti 1:", e.message);
        return 1;
    }
};

const saveSeq = (n) => {
    fs.writeFileSync(SEQ_FILE, JSON.stringify({ seq: n }, null, 2));
};

//
// BUILD DATA
//
const buildDataBuffer = (spec, seqNum) => {
    const f1 = zeroPad(spec.protocolId, 2).slice(-2);
    const f2 = zeroPad(spec.terminalId, 2).slice(-2);
    const f3 = zeroPad(spec.sourceId, 2).slice(-2);
    const f4 = zeroPad(seqNum, 4).slice(-4);
    const f5 = zeroPad(spec.transactionType, 2).slice(-2);
    const f6 = spec.printerFlag.toString().slice(0, 1);
    const f7 = zeroPad(spec.cashierId, 2).slice(-2);
    const f8 = spec.transactionNumber ? zeroPad(spec.transactionNumber, 6).slice(-6) : "";

    const parts = [];
    const fixedHeader = f1 + f2 + f3 + f4 + f5 + f6 + f7 + f8;
    parts.push(fixedHeader);

    // Polja i FS
    const optionalFields = [
        spec.amount1 || "",
        spec.amount2 || "",
        spec.amount1 ? (spec.amountExponent || "+0") : "",
        spec.amount1 ? (spec.currency || "") : "",
        spec.cardDataSource || "",
        spec.isoTrack2 || "",
        spec.isoTrack1 || "",
        spec.authCode || "",
        spec.tid || "",
        spec.info || ""
    ];

    for (let i = 0; i < optionalFields.length; i++) {
        parts.push(String.fromCharCode(FS));
        parts.push(optionalFields[i]);
    }

    // trailing FS
    parts.push(String.fromCharCode(FS));

    return Buffer.from(parts.join(""), "ascii");
};

//
// SERIAL PORT SETUP
//
let port = null;
let currentPortPath = null;
let rxState = {
    collecting: false,
    dataBuffer: [],
    expectingLRC: false
};
let pendingAck = null;

const handleControlByteDuringWait = (b) => {
    if (!pendingAck) return false;
    if (b === ACK) {
        clearTimeout(pendingAck.timeoutId);
        pendingAck.resolve({ ack: true });
        pendingAck = null;
        return true;
    }
    if (b === NAK) {
        clearTimeout(pendingAck.timeoutId);
        pendingAck.resolve({ ack: false });
        pendingAck = null;
        return true;
    }
    return false;
};

const ensurePort = async (portPath) => {
    //console.log(" port:", port);
    //console.log("Ensuring port:", portPath);
    if (port && port.isOpen && currentPortPath === portPath) 
        return;

    if (port && port.isOpen && currentPortPath !== portPath) {
        console.log("Zatvaranje prethodnog porta:", currentPortPath);
        await new Promise(res => port.close(res));
    }

    port = new SerialPort({
        path: portPath,
        baudRate: BAUDRATE,
        dataBits: 8,
        parity: "none",
        stopBits: 1,
        autoOpen: false
    });

    currentPortPath = portPath;

    // **Premještanje listenera odmah nakon kreiranja porta**
    port.on("data", (data) => {
        for (const b of data) {
            if (!rxState.collecting && (b === ACK || b === NAK)) {
                if (handleControlByteDuringWait(b)) continue;
            }

            if (b === STX) {
                rxState.collecting = true;
                rxState.dataBuffer = [];
                rxState.expectingLRC = false;
                continue;
            }

            if (!rxState.collecting) continue;

            if (b === ETX) {
                rxState.expectingLRC = true;
                continue;
            }

            if (rxState.expectingLRC) {
                const receivedLRC = b;
                const dataBuf = Buffer.from(rxState.dataBuffer);

                // Terminal računa LRC bez STX-a (spec. primjer 12.3: ...03 3A);
                // s uključenim STX-om svaka bi poruka dobila NAK i stizala ponovno.
                const lrcCalc = computeLRC(Buffer.concat([dataBuf, Buffer.from([ETX])]));
                if (lrcCalc === receivedLRC) {
                    port.write(Buffer.from([ACK]));
                    // Neispravan LRC dobije NAK pa ga terminal šalje ponovno;
                    // obrađuje se samo ispravno primljena poruka.
                    try { handleFrame(dataBuf); } catch (e) { console.error(e); }
                } else {
                    port.write(Buffer.from([NAK]));
                }

                rxState.collecting = false;
                rxState.dataBuffer = [];
                rxState.expectingLRC = false;
                continue;
            }

            rxState.dataBuffer.push(b);
        }
    });

    await new Promise((resolve, reject) => {
        port.open(err => err ? reject(err) : resolve());
    });

    console.log("Serial port otvoren:", portPath);
};

//
// POS PARSING
//
const parsePosResponse = (dataBuf) => {
    const FS_CHAR = String.fromCharCode(0x1C);
    const ascii = dataBuf.toString("ascii");

    const headerRaw = ascii.slice(0, 36);
    const header = {
        protocolId: headerRaw.slice(0, 2),
        terminalId: headerRaw.slice(2, 4),
        sourceId: headerRaw.slice(4, 6),
        seq: headerRaw.slice(6, 10),
        transactionType: headerRaw.slice(10, 12),
        transactionFlag: headerRaw.slice(12, 14),
        transactionNumber: headerRaw.slice(14, 20),
        batchNumber: headerRaw.slice(20, 24),
        transactionDate: headerRaw.slice(24, 30),
        transactionTime: headerRaw.slice(30, 36)
    };

    let body = ascii.slice(36);
    if (body[0] !== FS_CHAR) {
        const idx = body.indexOf(FS_CHAR);
        body = idx !== -1 ? body.slice(idx) : "";
    }
    body = body.slice(1);
    const rawFields = body.split(FS_CHAR);

    const fieldOrder = [
        "PIN", "transactionAmount1", "transactionAmount2", "amountExponent", "currency",
        "cardDataSource", "cardNumber", "expirationDate", "isoTrack2", "isoTrack1",
        "authorizationSourceCode", "authCode", "authInfo", "tid", "uidNumber",
        "cardType", "transactionName", "currencySymbol", "merchantName", "merchantAddress",
        "debitCreditMessage", "footer", "displayMessage", "hotListNumber", "visaTicketOrISOResponse",
        "tvr", "tsi", "arpc", "nrOfScripts", "authStatus", "aid", "appLabel", "signatureRequired",
        "cvmResults", "atc", "vehicleOrDriverCode", "mileage", "additionalInfo", "statusCode",
        "acquirer", "topUpVoucherData", "transactionIdentifier", "subscriptionData", "banknetTraceNumber"
    ];

    const response = { ...header };
    for (let i = 0; i < fieldOrder.length; i++) response[fieldOrder[i]] = rawFields[i] ?? "";

    console.log("==== PARSIRANI JSON (FULL) ====");
    console.log(JSON.stringify(response, null, 2));
    console.log("==============================");

    return response;
};

//
// SEND FRAME
//
const sendFrameAndWaitAck = async (frameBuffer) => {
    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
        await new Promise((res, rej) => {
            port.write(frameBuffer, (err) => {
                if (err) return rej(err);
                port.drain((dErr) => {
                    if (dErr) return rej(dErr);
                    res();
                });
            });
        });

        const ackResult = await new Promise((resolve) => {
            const timeoutId = setTimeout(() => resolve({ timeout: true }), ACK_TIMEOUT_MS);
            pendingAck = { resolve, reject: () => { }, timeoutId };
        });

        if (ackResult.timeout) continue;
        if (ackResult.ack === true) return true;
    }
    return false;
};

function normalizeAmount(value) {
    if (!value) return { amount: "" };
    const num = Number(value);
    if (isNaN(num)) throw new Error(`Neispravan iznos: ${value}`);
    const minorUnits = Math.round(num * 100);
    return { amount: String(minorUnits) };
}

const resetSeqIfNeeded = () => {
    try {
        if (!fs.existsSync(SEQ_FILE)) return;

        const raw = fs.readFileSync(SEQ_FILE, "utf8");
        const { seq } = JSON.parse(raw);

        if (Number(seq) > 5000) {
            fs.unlinkSync(SEQ_FILE);
            console.log("SEQ resetiran (bio > 5000)");
        }
    } catch (e) {
        console.warn("SEQ reset fallback, brišem file:", e.message);
        try { fs.unlinkSync(SEQ_FILE); } catch {
            console.warn("SEQ unlinkSync");
        }
    }
};

async function portExists(portPath) {
  const ports = await SerialPort.list()
  return ports.some(p => (p.path || p.comName) === portPath)
}



const otpPaymentHandler = async (data) => {
    resetSeqIfNeeded();
    console.log('DATA OTP POS',data)
    console.log("isRenderer?", process.type === "renderer");
    console.log("electron", process.versions.electron);
    console.log("node", process.versions.node);
    const settingsData = await systemSettingsDataModel.findOne();
    const comPort = settingsData?.pos_port;
    if (!comPort) {
        throw new Error('POS port nije postavljen u Settings (system_settings.pos_port). Otvori System Settings i odaberi COM port.');
    }
    if (!(await portExists(comPort))) {
        throw new Error(`POS nije spojen (port ${comPort} nije pronađen).`);
    }
    await ensurePort(comPort);


    let seq = loadSeq();
    const seqToUse = data.seq || seq;
    saveSeq(seq + 1);

    const amount1Normalized = normalizeAmount(data.amount1);
    const amount2Normalized = normalizeAmount(data.amount2);

    const messageSpec = {
        protocolId: data.protocolId || "00",
        terminalId: data.terminalId || "00",
        sourceId: data.sourceId || "00",
        transactionType: data.transactionType || "01",
        printerFlag: data.printerFlag || "0",
        //printerFlag: settingsData.pos_print_on_app ? "0":"1",
        cashierId: data.cashierId || "01",
        transactionNumber: data.transactionNumber || "",
        amount1: amount1Normalized.amount || "",
        amount2: amount2Normalized.amount || "",
        amountExponent: data.amountExponent || "",
        currency: data.currency || "",
        cardDataSource: data.cardDataSource || "",
        isoTrack2: data.isoTrack2 || "",
        isoTrack1: data.isoTrack1 || "",
        authCode: data.authCode || "",
        tid: data.tid || "",
        info: data.info || ""
    };

    const dataBuffer = buildDataBuffer(messageSpec, seqToUse);
    const lrcCalc = computeLRC(Buffer.concat([Buffer.from([STX]), dataBuffer, Buffer.from([ETX])]));
    const frame = Buffer.concat([Buffer.from([STX, STX]), dataBuffer, Buffer.from([ETX, lrcCalc])]);

    const ok = await sendFrameAndWaitAck(frame);
    if (!ok) throw new Error("Nije dobiven ACK");

    // Konačni odgovor stiže kroz handleFrame; usput terminal smije poslati
    // Hold (20) i događaje, a desk Break (90) na koji dolazi 92.
    // Bez odgovora desk ponavlja ISTI zahtjev s istim seq (spec. 7.1): terminal
    // obrađenu transakciju ne šalje ponovno u banku, nego vrati zapis iz dnevnika.
    return new Promise((resolve, reject) => {
        const tx = {
            seq: seqToUse,
            timeoutId: null,
            ponavljanje: 0,
            done: (err, res) => {
                clearTimeout(tx.timeoutId);
                if (currentTx === tx) currentTx = null;
                setPosBusy(false);
                if (err) reject(err); else resolve(res);
            },
            armTimeout: (ms) => {
                clearTimeout(tx.timeoutId);
                tx.timeoutId = setTimeout(tx.onTimeout, ms);
            },
            onTimeout: async () => {
                if (currentTx !== tx) return;
                if (tx.ponavljanje >= MAX_PONAVLJANJA) {
                    tx.done(new Error(
                        "Terminal ne odgovara – status transakcije nije poznat. " +
                        "Provjerite na terminalu je li transakcija odobrena prije ponovne naplate."
                    ));
                    return;
                }
                tx.ponavljanje += 1;
                const info = `Terminal ne odgovara – provjeravam status transakcije (${tx.ponavljanje}/${MAX_PONAVLJANJA})…`;
                console.warn("POS bez odgovora, ponavljam zahtjev s istim seq", seqToUse, `(${tx.ponavljanje}/${MAX_PONAVLJANJA})`);
                setPosBusy(true, info);
                let acked = false;
                try { acked = await sendFrameAndWaitAck(frame); } catch (e) { console.error("POS ponavljanje:", e); }
                if (currentTx !== tx) return; // odgovor je stigao u međuvremenu
                if (!acked) console.warn("POS nije potvrdio ponovljeni zahtjev");
                tx.armTimeout(PONAVLJANJE_TIMEOUT_MS);
            },
        };
        currentTx = tx;
        tx.armTimeout(TX_TIMEOUT_MS);
        setPosBusy(true);
    });
};

//
// PRIJEM PORUKA S TERMINALA (ECR-POS v1.38): prva dva znaka su oznaka poruke.
//
const TX_TIMEOUT_MS = 90000;
const HOLD_TIMEOUT_MS = 120000; // uz Hold blagajna čeka do 2 min (spec. 8.2)
const BREAK_TIMEOUT_MS = 10000;
const MAX_PONAVLJANJA = 2;
const PONAVLJANJE_TIMEOUT_MS = 30000;

let currentTx = null;      // transakcija koja čeka konačni odgovor
let breakWaiter = null;    // Break koji čeka odgovor 92
let posBusyListener = null;

const setPosBusy = (busy, info = "") => {
    try { posBusyListener && posBusyListener(busy, info); } catch (e) { console.error(e); }
};
const onPosBusyChange = (fn) => { posBusyListener = fn; };

const handleFrame = (dataBuf) => {
    const ascii = dataBuf.toString("ascii");
    const id = ascii.slice(0, 2);
    console.log("POS RX poruka", id, ascii.slice(0, 40).replace(/\x1c/g, "|"));

    if (id === "10") {
        if (!currentTx) {
            console.warn("POS odgovor bez transakcije koja ga čeka:", ascii.slice(0, 36));
            return;
        }
        // Odgovor nosi seq zahtjeva; zakašnjeli odgovor neke ranije transakcije se ne prihvaća.
        const seq = Number(ascii.slice(6, 10));
        if (seq !== Number(currentTx.seq) % 10000) {
            console.warn("POS odgovor za drugi seq", seq, "– čekam", currentTx.seq);
            return;
        }
        currentTx.done(null, parsePosResponse(dataBuf));
        return;
    }
    if (id === "22") {
        // Error: 22 + terminal(2) + source(2) + seq(4) + poruka
        const poruka = ascii.slice(10).replace(/[\x1c\x00]/g, " ").trim();
        console.warn("POS Error poruka:", ascii);
        // Kod ponovljenog zahtjeva terminal može još obrađivati original;
        // greška tada ne znači da transakcija nije prošla, čeka se dalje.
        if (currentTx && currentTx.ponavljanje > 0) return;
        if (currentTx) currentTx.done(new Error(`Terminal javlja grešku${poruka ? ": " + poruka : ""}`));
        return;
    }
    if (id === "20") {
        console.log("POS Hold:", ascii.slice(10).trim());
        if (currentTx) currentTx.armTimeout(HOLD_TIMEOUT_MS);
        return;
    }
    if (id === "92") {
        // 92 + terminal(2) + source(2) + seq(4) + status(3) + last error(12) + poruka
        const status = ascii.slice(10, 13);
        const lastError = ascii.slice(13, 25);
        const poruka = ascii.slice(25).trim();
        console.log("POS Break odgovor:", { status, lastError, poruka, raw: ascii });
        if (breakWaiter) breakWaiter({ status, lastError, poruka });
        return;
    }
    console.log("POS poruka", id, "(ignorirano):", ascii);
};

// Break Request (spec. 8.4, primjer 12.3): 90 + terminal + source + seq + tip + 00 + 00, bez FS.
// Tip 01 = prekid transakcije; hoće li ga terminal prihvatiti ovisi o aplikaciji na terminalu.
const cancelCardPaymentHandler = async () => {
    if (!currentTx || !port || !port.isOpen) {
        return { sent: false, message: "Nema kartične transakcije u tijeku." };
    }
    const seq = loadSeq();
    saveSeq(seq + 1);
    const body = Buffer.from("90" + "00" + "00" + zeroPad(seq, 4).slice(-4) + "01" + "00" + "00", "ascii");
    const lrc = computeLRC(Buffer.concat([Buffer.from([STX]), body, Buffer.from([ETX])]));
    const frame = Buffer.concat([Buffer.from([STX, STX]), body, Buffer.from([ETX, lrc])]);

    console.log("POS Break 01 (prekid transakcije), seq", seq);
    const odgovor = new Promise((resolve) => {
        const t = setTimeout(() => { breakWaiter = null; resolve(null); }, BREAK_TIMEOUT_MS);
        breakWaiter = (r) => { clearTimeout(t); breakWaiter = null; resolve(r); };
    });
    console.log("POS TX:", frame.toString("hex"));
    const acked = await sendFrameAndWaitAck(frame);
    if (!acked) {
        breakWaiter = null;
        return { sent: false, message: "Terminal nije potvrdio zahtjev za prekid." };
    }
    const r = await odgovor;
    if (!r) return { sent: true, accepted: null, message: "Terminal nije odgovorio na zahtjev za prekid." };
    return {
        sent: true,
        accepted: r.status === "000",
        status: r.status,
        message: r.poruka || (r.status === "000" ? "" : "Terminal ne može prekinuti transakciju."),
    };
};


module.exports = { otpPaymentHandler, closePosPort, cancelCardPaymentHandler, onPosBusyChange };