// Test lokalne mreže između skenera: s računala na istom Wi-Fi-ju pošalje
// potpisanu poruku o validaciji, istog oblika kao LanSyncModule (Kotlin).
//
//   node scripts/lanSyncPosalji.mjs <lan_sync_key> <ticket_uuid> [broadcast_adresa]
//
// Ključ: basic_data.lan_sync_key (channel-terminals, handlers/lanSyncKey.js).
// Na uređaju koji drži tu kartu u validaciji ona mora odmah postati
// "već validirano · Uređaj: TEST-PC".
import dgram from 'node:dgram';
import crypto from 'node:crypto';

const [kljuc, ticketUuid, adresa = '255.255.255.255'] = process.argv.slice(2);
if (!kljuc || !ticketUuid) {
    console.log('uporaba: node scripts/lanSyncPosalji.mjs <lan_sync_key> <ticket_uuid> [broadcast_adresa]');
    process.exit(1);
}
const json = JSON.stringify({
    t: 'validacija', d: 'TEST-PC', ticket_uuid: ticketUuid,
    validate_data: new Date().toISOString(), terminal_name: 'TEST-PC', operator: 'test',
});
const potpis = crypto.createHmac('sha256', Buffer.from(kljuc, 'hex')).update(json, 'utf8').digest('hex');
const poruka = Buffer.from(`TLS1|${potpis}|${json}`, 'utf8');
const s = dgram.createSocket('udp4');
s.bind(() => {
    s.setBroadcast(true);
    s.send(poruka, 47321, adresa, (e) => {
        console.log(e ? `greška: ${e.message}` : `poslano na ${adresa}:47321`);
        s.close();
    });
});
