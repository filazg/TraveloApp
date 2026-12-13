import api from '../api/client';
import { ENDPOINTS } from '../api/config';
import { deletePendingAttempt, loadPendingAttempts, savePendingAttempt, saveValidationLog } from '../db/repo';

// Prijava jednog očitanja karte.
//
// Prijavljuje se SVAKO očitanje, i ono koje uređaj sam odbije: drugo očitanje
// iste karte i pokušaj ukrcaja storniranom kartom su upravo ono što kontrola
// treba vidjeti. Bez toga u portalu ostane samo prvi, uspješni prolaz.
//
// Zapis prvo ide u red pa se šalje u pozadini — djelatnik na vratima ne smije
// čekati mrežu, a bez mreže prijava odlazi pri sljedećoj sinkronizaciji.
export async function prijaviPokusaj({ ticketUuid, ticketCode, ticketType, scanned, kada, terminalUuid, operator, outcome, note, routeUuid }) {
    if (!ticketUuid) {return false;}
    const vrijeme = kada || new Date().toISOString();
    // Poslužitelj operatera zapisuje kao tekst; objekt bi mu srušio zapis.
    const imeOperatera = typeof operator === 'object' && operator !== null
        ? (operator.name || operator.uuid || '')
        : (operator || '');

    // Povijest ostaje na uređaju i kad zapis ode poslužitelju; red neposlanih se
    // prazni, pa se iz njega ne bi imalo što prikazati.
    try {
        await saveValidationLog({
            ticketUuid,
            ticketCode,
            ticketType,
            outcome,
            note,
            operator: imeOperatera,
            validatedAt: vrijeme,
            routeUuid,
        });
    } catch (e) {
        console.log('[prijaviPokusaj] povijest nije zapisana:', e?.message || e);
    }

    try {
        await savePendingAttempt({
            ticketUuid,
            scanned,
            validatedAt: vrijeme,
            terminalUuid,
            operator: imeOperatera,
            outcome,
            routeUuid,
            note,
        });
    } catch (e) {
        console.log('[prijaviPokusaj] red neposlanih nije zapisan:', e?.message || e);
    }

    try {
        api.post(
            ENDPOINTS.validateTicket,
            {
                ticket_uuid: ticketUuid,
                // Otisak s papira: poslužitelj iz njega čita oznaku i po njoj
                // razlikuje kopiju od originala.
                scanned: scanned || undefined,
                terminal_uuid: terminalUuid,
                operator: imeOperatera,
                validated_at: vrijeme,
                // Polazak na kojem se očitavalo i je li karta bila s drugog:
                // poslužitelj zna kojoj vožnji karta pripada, ali ne i gdje je
                // djelatnik stajao.
                route_uuid: routeUuid || undefined,
                other_voyage: !!note,
            },
            { timeout: 8000 },
        )
            .then(() => makniIzReda(ticketUuid, vrijeme))
            .catch((e) => console.log('[prijaviPokusaj] slanje nije prošlo, ostaje u redu:', e?.message || e));
    } catch (e) {
        console.log('[prijaviPokusaj] POST error:', e?.message || e);
    }
    return true;
}

// Validacija s poslužiteljem kao sucem.
//
// Na istom polasku radi više skenera. Kad je mreža tu, poslužitelj presuđuje:
// kartu validira atomski i drugom uređaju koji je očita vrati "već validirano"
// s podacima prve validacije. Bez mreže, ili kad poslužitelj ne odgovori u
// roku, uređaj odlučuje sam kao i dosad (lokalno + red za slanje) — djelatnik
// na vratima ne smije stajati.
//
// Vraća { status: 'validated' | 'already' | 'rejected' | 'offline', ... }.
// 0,8 s: dobra veza odgovara za 0,1–0,3 s, pa se provjera radi online, a
// loša veza brzo prepušta odluku uređaju.
const ROK_POSLUZITELJA_MS = 800;

// Gateway zna odmotati jedan sloj odgovora, pa podaci dolaze i top-level i pod .data.
const podaciOdgovora = (body) => {
    if (!body || typeof body !== 'object') return {};
    const unutra = body.data;
    if (unutra && typeof unutra === 'object' && ('validated' in unutra || 'already_validated' in unutra)) return unutra;
    return body;
};

export async function validirajOdmah({ ticketUuid, ticketCode, ticketType, scanned, kada, terminalUuid, operator, note, routeUuid }, rokMs = ROK_POSLUZITELJA_MS) {
    const vrijeme = kada || new Date().toISOString();
    const imeOperatera = typeof operator === 'object' && operator !== null
        ? (operator.name || operator.uuid || '')
        : (operator || '');
    const povijest = (outcome) => saveValidationLog({
        ticketUuid, ticketCode, ticketType, outcome, note,
        operator: imeOperatera, validatedAt: vrijeme, routeUuid,
    }).catch((e) => console.log('[validirajOdmah] povijest nije zapisana:', e?.message || e));

    const zahtjev = api.post(
        ENDPOINTS.validateTicket,
        {
            ticket_uuid: ticketUuid,
            scanned: scanned || undefined,
            terminal_uuid: terminalUuid,
            operator: imeOperatera,
            validated_at: vrijeme,
            route_uuid: routeUuid || undefined,
            other_voyage: !!note,
        },
        { timeout: 8000 },
    );
    const ishod = await Promise.race([
        zahtjev.then((r) => ({ r }), (e) => ({ e })),
        new Promise((res) => setTimeout(() => res({ istekao: true }), rokMs)),
    ]);

    if (ishod.r) {
        const d = podaciOdgovora(ishod.r.data);
        if (d.already_validated) {
            await povijest('already_validated');
            return { status: 'already', prva: d.prva_validacija || null, validateData: d.validate_data || null };
        }
        if (d.validated) {
            await povijest('validated');
            return { status: 'validated', validateData: d.validate_data || vrijeme };
        }
    }
    // Poslužitelj je kartu odbio (stornirana, neaktivna). 404 se NE smatra
    // odbijanjem: karta prodana na ovom uređaju bez mreže još nije stigla na
    // poslužitelj, a putnik je stvaran.
    const kod = ishod.e?.response?.status;
    if (kod === 409) {
        await povijest('canceled');
        const poruka = podaciOdgovora(ishod.e.response.data)?.message || ishod.e.response.data?.data?.message;
        return { status: 'rejected', message: poruka || 'Karta je odbijena na poslužitelju.' };
    }

    // Bez odgovora u roku: odluka uređaja, kao dosad. Zapis ide u red; ako
    // zahtjev koji je još u tijeku ipak prođe, sam se makne iz reda — inače bi
    // se poslao dvaput i u Kontroli ispao kao lažni sukob.
    await povijest('validated');
    try {
        await savePendingAttempt({
            ticketUuid, scanned, validatedAt: vrijeme, terminalUuid,
            operator: imeOperatera, outcome: 'validated', routeUuid, note,
        });
    } catch (e) {
        console.log('[validirajOdmah] red neposlanih nije zapisan:', e?.message || e);
    }
    if (ishod.istekao) {
        zahtjev.then(() => makniIzReda(ticketUuid, vrijeme)).catch(() => {});
    }
    return { status: 'offline', validateData: vrijeme };
}

// Očitanje koje uređaj odbije sam, bez pitanja poslužitelja: karta koju uopće
// ne poznaje i karta koja nije za ovaj polazak. Zapisuje se samo na uređaj —
// poslužitelju se ne javlja jer bi ga poziv na /validate_ticket odveo u
// validaciju karte koju je djelatnik upravo odbio.
export async function zabiljeziOcitanje({ ticketUuid, ticketCode, ticketType, kada, operator, outcome, note, routeUuid }) {
    const vrijeme = kada || new Date().toISOString();
    const imeOperatera = typeof operator === 'object' && operator !== null
        ? (operator.name || operator.uuid || '')
        : (operator || '');
    try {
        await saveValidationLog({
            ticketUuid,
            ticketCode,
            ticketType,
            outcome,
            note,
            operator: imeOperatera,
            validatedAt: vrijeme,
            routeUuid,
        });
        return true;
    } catch (e) {
        console.log('[zabiljeziOcitanje] povijest nije zapisana:', e?.message || e);
        return false;
    }
}

// Zapis se iz reda miče po paru (karta, vrijeme) — istom kojim je i upisan.
async function makniIzReda(ticketUuid, kada) {
    try {
        const red = await loadPendingAttempts(500);
        const nas = red.find((v) => v.ticket_uuid === ticketUuid && v.validated_at === kada);
        if (nas) {await deletePendingAttempt(nas.id);}
    } catch (e) {
        console.log('[prijaviPokusaj] brisanje iz reda nije uspjelo:', e?.message || e);
    }
}
