const amqp = require('amqplib/callback_api');

// Boat i bus stack dijele isti broker. Bez namespacea oba projekta slušaju queue
// istog imena pa broker poruke dijeli round-robinom — polovica event-a završi u
// drugom projektu i sinkronizacija ispada nasumična.
const BROKER_NS = process.env.TRAVELO_BROKER_NS || 'boat';

const travelo_publisher = (queueName, message)=>{
    try {
        amqp.connect(process.env.RABBITMQ_URL || (process.env.APP_ENV === 'prod' ? (console.error('[broker] RABBITMQ_URL nije postavljen — na produkciji nema rezervnog brokera'), '') : 'amqp://kl-admin1:kl-admin123@209.38.200.220'), (err, connection)=>{
        // Bez brokera se poruka gubi, ali servis radi dalje — prije je
        // `throw` iz callbacka rušio cijeli proces.
        if(err){
            console.log('PUBLISHER connect error:', err?.message || err);
            return;
        }
            connection.on('error', (e)=> console.log('PUBLISHER connection error:', e?.message || e));
            connection.createChannel((err, channel)=>{
                if(err){
                    console.log('PUBLISHER channel error:', err?.message || err);
                    try { connection.close(); } catch (_) { /* vec zatvoreno */ }
                    return;
                }
                let queue = `${queueName}_${BROKER_NS}`;
                let msg = JSON.stringify(message);
                channel.assertQueue(queue,{
                    durable: false
                });
                channel.sendToQueue(queue, Buffer.from(msg));
                setTimeout(()=>{
                    connection.close();
                }, 1000)
                })
                })
    } catch (error) {
        console.log('PUBLISHER ERROR: ', error)
    }
}

module.exports = {
    travelo_publisher
}