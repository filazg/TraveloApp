const amqp = require("amqplib");
const crypto = require("crypto");

// Validacije karata između instanci channel-terminals servisa (više app VM-ova
// iza load balancera). Uređaj je na otvorenoj vezi s JEDNOM instancom, a karta
// se zna validirati na drugoj — bez ovoga skener na drugom stroju ne bi odmah
// saznao da je karta prošla na drugom ulazu.
//
// RabbitMQ fanout: svaka instanca objavi validaciju na exchange, a ima svoj
// privremeni red (exclusive, nestaje s vezom) na koji stižu validacije svih
// instanci. Vlastite poruke se preskaču — svojim uređajima instanca javlja
// odmah, bez kruga kroz broker.
//
// Broker nije preduvjet: bez njega (ili dok se ponovno spaja) javlja se samo
// uređajima na istoj instanci, kao kad je servis radio sam. Greške brokera ne
// smiju srušiti servis (callback_api s `throw` je rušio proces).
const BROKER_NS = process.env.TRAVELO_BROKER_NS || "boat";
const EXCHANGE = `travelo_validacije_${BROKER_NS}`;
const URL = process.env.RABBITMQ_URL || (process.env.APP_ENV === 'prod' ? (console.error('[broker] RABBITMQ_URL nije postavljen — na produkciji nema rezervnog brokera'), '') : "amqp://kl-admin1:kl-admin123@209.38.200.220");
const PONOVNO_MS = 5 * 1000;

const instanca = crypto.randomUUID();
let kanal = null;
let pokrenuto = false;
let isporuci = () => {};

const spoji = async () => {
    try {
        const veza = await amqp.connect(URL);
        veza.on("error", (e) => console.log("[validacije-broker] greška veze:", e?.message || e));
        veza.on("close", () => {
            kanal = null;
            console.log("[validacije-broker] veza zatvorena — ponovno za", PONOVNO_MS / 1000, "s");
            setTimeout(spoji, PONOVNO_MS);
        });
        const ch = await veza.createChannel();
        ch.on("error", (e) => console.log("[validacije-broker] greška kanala:", e?.message || e));
        await ch.assertExchange(EXCHANGE, "fanout", { durable: false });
        const { queue } = await ch.assertQueue("", { exclusive: true, autoDelete: true });
        await ch.bindQueue(queue, EXCHANGE, "");
        await ch.consume(queue, (msg) => {
            if (!msg) return;
            try {
                const p = JSON.parse(msg.content.toString());
                if (p?.instanca !== instanca && p?.podaci) isporuci(p.podaci);
            } catch (e) {
                console.log("[validacije-broker] neispravna poruka:", e?.message || e);
            }
        }, { noAck: true });
        kanal = ch;
        console.log(`[validacije-broker] spojeno (${EXCHANGE})`);
    } catch (e) {
        kanal = null;
        console.log("[validacije-broker] spajanje nije uspjelo:", e?.message || e, "— ponovno za", PONOVNO_MS / 1000, "s");
        setTimeout(spoji, PONOVNO_MS);
    }
};

// lokalnoIsporuci: kako validaciju s druge instance javiti uređajima ove.
const pokreniValidacijeBroker = (lokalnoIsporuci) => {
    if (pokrenuto) return;
    pokrenuto = true;
    isporuci = lokalnoIsporuci;
    spoji();
};

// Pošalji ostalim instancama. Bez veze se tiho preskače (lokalno je već javljeno).
const posaljiOstalima = (podaci) => {
    if (!kanal) return;
    try {
        kanal.publish(EXCHANGE, "", Buffer.from(JSON.stringify({ instanca, podaci })));
    } catch (e) {
        console.log("[validacije-broker] objava nije uspjela:", e?.message || e);
    }
};

module.exports = { pokreniValidacijeBroker, posaljiOstalima };
