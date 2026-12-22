const amqp = require('amqplib');
const { syncHarborsDataController, syncRoutesDataController, syncLinesDataController } = require('./syncControllers/syncBoatServiceController');
const { syncBusinessPremisesController } = require('./syncControllers/syncBackofficeControllers');

// Boat i bus stack dijele isti broker. Bez namespacea oba projekta slušaju queue
// istog imena pa broker poruke dijeli round-robinom — polovica event-a završi u
// drugom projektu i sinkronizacija ispada nasumična.
const BROKER_NS = process.env.TRAVELO_BROKER_NS || 'boat';
const RABBITMQ_URL = process.env.RABBITMQ_URL || (process.env.APP_ENV === 'prod' ? (console.error('[broker] RABBITMQ_URL nije postavljen — na produkciji nema rezervnog brokera'), '') : 'amqp://kl-admin1:kl-admin123@209.38.200.220');
const RECONNECT_MS = 5000;

// Obrada jedne poruke. Greška u obradi se samo zapiše — poruka se ionako
// potvrđuje, a servis nastavlja raditi.
const handleMessage = async (message) => {
    if (message.path === 'update_harbors') {
        console.log(message);
        await syncHarborsDataController();
    } else if (message.path === 'update_lines') {
        await syncLinesDataController();
    } else if (message.path === 'update_sales_routes') {
        console.log(message);
        await syncRoutesDataController(message.data);
    } else if (message.path === 'update_business_premises') {
        await syncBusinessPremisesController();
    }
};

// Broker nije uvjet za rad servisa: kad se ne može spojiti (krivi URL,
// odbijena prijava, broker ugašen) ili veza pukne, greška se zapiše i
// pokušava se ponovno za 5 s. Prije se greška bacala iz callbacka i rušila
// cijeli servis u petlju ponovnog pokretanja.
const startSubscriber = async (queueName) => {
    const queue = `${queueName}_${BROKER_NS}`;
    const retry = () => setTimeout(() => startSubscriber(queueName), RECONNECT_MS);
    try {
        const connection = await amqp.connect(RABBITMQ_URL);
        connection.on('error', (err) => console.log('subscriber connection error:', err?.message || err));
        connection.on('close', () => {
            console.log(`subscriber ${queue}: veza zatvorena, novi pokušaj za ${RECONNECT_MS / 1000} s`);
            retry();
        });

        const channel = await connection.createChannel();
        channel.on('error', (err) => console.log('subscriber channel error:', err?.message || err));
        await channel.assertQueue(queue, { durable: false });
        await channel.consume(queue, async (msg) => {
            if (!msg) return;
            try {
                await handleMessage(JSON.parse(msg.content.toString()));
            } catch (err) {
                console.log(`subscriber ${queue} obrada poruke:`, err?.message || err);
            } finally {
                try { channel.ack(msg); } catch (_) { /* kanal zatvoren */ }
            }
        });
        console.log(`subscriber spojen: queue=${queue}`);
    } catch (error) {
        console.log(`subscriber ${queue} connect error:`, error?.message || error, `— novi pokušaj za ${RECONNECT_MS / 1000} s`);
        retry();
    }
};

const travelo_subscriber = async (queueName) => {
    startSubscriber(queueName);
};

module.exports = {
    travelo_subscriber
}
