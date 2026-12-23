import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, AppState, Modal, NativeEventEmitter, NativeModules, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSelector } from 'react-redux';
import { colors } from '../theme/colors';
import { authData } from '../store/slices/authSlice';
import { getUpdatePolicy, useUpdatePolicy } from '../services/updatePolicy';
import { getActiveGateway, reportDeviceVersion } from '../api/client';

// Nova verzija prema pravilu s poslužitelja (portal: Sistem → Verzije aplikacija).
//
// Prozor PREKO aplikacije — operater mora odlučiti: „Nadogradi" ili X (odgoda),
// ako razina dopušta:
//   obavijest   — X odgađa 1 h, poslije odgode ništa
//   preporuceno — X odgađa 1 h, poslije odgode mala traka na vrhu
//   vazno       — X odgađa 1 h (i nova prijava ga opet otvara), traka; rok → kritično
//   kriticno    — bez X-a, samo „Nadogradi"
// Instalacija: tiha kad je TraveloApp vlasnik uređaja (kiosk); inače
// poluautomatska — Android otvori svoj prozor „Instalirati?" i operater potvrdi
// (prvi put aplikacija traži dopuštenje „Instaliranje nepoznatih aplikacija").
// Kad nadogradnja ne uspije ili je operater otkaže, i kritični prozor dobije X
// — da se smjena može zatvoriti; prodaja ostaje blokirana.
//
// Nakon „Nadogradi" cijeli ekran je zaključan (preuzimanje → instalacija) dok
// se nova verzija ne pokrene; greška ga otključava uz poruku.
const { AppUpdate } = NativeModules;
const ODGODA_MS = 60 * 60 * 1000;

const STIL = {
    obavijest: { bg: colors.secondary, fg: colors.primaryDark },
    preporuceno: { bg: colors.secondary, fg: colors.primaryDark },
    vazno: { bg: colors.warning, fg: '#FFFFFF' },
    kriticno: { bg: colors.error, fg: '#FFFFFF' },
};

const formatRok = (v) => {
    const d = v ? new Date(v) : null;
    if (!d || Number.isNaN(d.getTime())) return null;
    const p = (n) => String(n).padStart(2, '0');
    return `${p(d.getDate())}.${p(d.getMonth() + 1)}.${d.getFullYear()}. ${p(d.getHours())}:${p(d.getMinutes())}`;
};

// Puna adresa APK-a: s poslužitelja (Spaces na produkciji); putanja bez domene
// ide na domenu gatewaya (test).
const adresaApka = async (file) => {
    if (/^https?:\/\//i.test(file.url || '')) return file.url;
    const gw = await getActiveGateway();
    const izvor = (String(gw).match(/^(https?:\/\/[^/]+)/) || [])[1] || gw;
    return `${izvor}${file.url || `/mobile-updates/${encodeURIComponent(file.name)}`}`;
};

export default function UpdateBanner() {
    const pravilo = useUpdatePolicy();
    const auth = useSelector(authData);
    const [tiho, setTiho] = useState(false);
    const [odgodaDo, setOdgodaDo] = useState(0);
    const [rad, setRad] = useState(null); // null | { faza: 'priprema'|'preuzimanje'|'instalacija', posto }
    const [greska, setGreska] = useState(null);
    const [trebaDopustenje, setTrebaDopustenje] = useState(false);
    const [, osvjezi] = useState(0);
    const zadnjiOperater = useRef(null);

    useEffect(() => {
        AppUpdate?.canSilentInstall?.().then((x) => setTiho(!!x)).catch(() => setTiho(false));
    }, [pravilo?.latest_version]);

    useEffect(() => {
        if (!AppUpdate) return undefined;
        const em = new NativeEventEmitter(AppUpdate);
        const a = em.addListener('AppUpdateProgress', (e) => setRad((r) => (r ? { ...r, faza: 'preuzimanje', posto: e?.percent ?? r.posto } : r)));
        const b = em.addListener('AppUpdateStatus', (e) => {
            // Bez vlasnika uređaja Android je otvorio prozor za potvrdu.
            if (e && e.cekaPotvrdu) { setRad({ faza: 'potvrda', posto: 100 }); return; }
            setRad(null);
            if (e && e.ok === false) setGreska(e.message || 'Instalacija nije uspjela.');
        });
        return () => { a.remove(); b.remove(); };
    }, []);

    // Nova prijava (drugi operater ili ponovna prijava) poništava odgodu — kod
    // „važno" se upozorenje mora vidjeti pri svakoj prijavi.
    const operater = auth.operator?.user_username || auth.operator?.username || (auth.operator ? 'da' : null);
    useEffect(() => {
        if (operater && operater !== zadnjiOperater.current) setOdgodaDo(0);
        zadnjiOperater.current = operater;
    }, [operater]);

    // Povratak iz postavki: je li dopuštenje za instalaciju sad dano?
    useEffect(() => {
        if (!trebaDopustenje) return undefined;
        const sub = AppState.addEventListener('change', (st) => {
            if (st !== 'active') return;
            AppUpdate?.canRequestInstall?.().then((ok) => { if (ok) setTrebaDopustenje(false); }).catch(() => {});
        });
        return () => sub.remove();
    }, [trebaDopustenje]);

    // Kad odgoda istekne, prozor se vraća.
    useEffect(() => {
        if (!odgodaDo) return undefined;
        const t = setTimeout(() => osvjezi((x) => x + 1), Math.max(0, odgodaDo - Date.now()) + 500);
        return () => clearTimeout(t);
    }, [odgodaDo]);

    if (!pravilo && !rad && !greska) return null;

    const nadogradi = async () => {
        setGreska(null);
        // Uređaj bez kioska: prvo dopuštenje za instalaciju (jednom po uređaju).
        if (!tiho) {
            const smije = await AppUpdate?.canRequestInstall?.().catch(() => false);
            if (!smije) { setTrebaDopustenje(true); return; }
        }
        setRad({ faza: 'priprema', posto: 0 });
        try {
            // Svježe pravilo s poslužitelja na koji je uređaj sad spojen (adresa
            // APK-a, kontrolni zbroj) — ne zapamćeno s nekog drugog.
            await reportDeviceVersion(auth.operator?.user_username || null);
            const p = await getUpdatePolicy();
            if (!p) { setRad(null); return; }
            if (!p.file?.name) throw new Error('Za ovu verziju nije objavljen APK.');
            setRad({ faza: 'preuzimanje', posto: 0 });
            const put = await AppUpdate.download(await adresaApka(p.file), p.file.sha256 || null, p.file.name);
            setRad({ faza: 'instalacija', posto: 100 });
            await AppUpdate.install(put);
            // Dalje gasi sustav: stara verzija se zatvara, nova se sama pokrene
            // (bez kioska tek kad operater potvrdi u prozoru Androida).
        } catch (e) {
            setRad(null);
            setGreska(e?.message || 'Nadogradnja nije uspjela.');
        }
    };

    // ── Nadogradnja u tijeku: cijeli ekran zaključan ───────────────────────────
    if (rad) {
        const tekst = rad.faza === 'priprema' ? 'Priprema nadogradnje…'
            : rad.faza === 'preuzimanje' ? `Preuzimanje nove verzije… ${rad.posto}%`
                : rad.faza === 'potvrda' ? 'Potvrdite instalaciju u prozoru Androida (Instaliraj).'
                    : 'Instalacija — aplikacija će se sama ponovno pokrenuti.';
        return (
            <Modal visible transparent animationType="fade" onRequestClose={() => {}}>
                <View style={styles.pozadina}>
                    <View style={styles.kartica}>
                        <Text style={styles.naslov}>Nadogradnja</Text>
                        <ActivityIndicator size="large" color={colors.primary} style={{ marginVertical: 16 }} />
                        <Text style={styles.tekst}>{tekst}</Text>
                        {rad.faza === 'preuzimanje' && (
                            <View style={styles.traka}><View style={[styles.trakaPuno, { width: `${rad.posto}%` }]} /></View>
                        )}
                        <Text style={styles.sitno}>Ne gasite uređaj.</Text>
                    </View>
                </View>
            </Modal>
        );
    }

    if (!pravilo) {
        // Greška bez pravila (npr. uređaj je u međuvremenu ažuran).
        return greska ? (
            <Modal visible transparent animationType="fade" onRequestClose={() => setGreska(null)}>
                <View style={styles.pozadina}>
                    <View style={styles.kartica}>
                        <Text style={styles.naslov}>Nadogradnja</Text>
                        <Text style={styles.tekst}>{greska}</Text>
                        <TouchableOpacity style={styles.gumb} onPress={() => setGreska(null)}><Text style={styles.gumbTekst}>U redu</Text></TouchableOpacity>
                    </View>
                </View>
            </Modal>
        ) : null;
    }

    const { level, latest_version, message, rok } = pravilo;
    const s = STIL[level] || STIL.obavijest;
    const smijeOdgoditi = level !== 'kriticno' || !!greska;
    const odgodeno = odgodaDo > Date.now() && smijeOdgoditi;

    let naslov = `Dostupna je nova verzija ${latest_version}`;
    if (level === 'vazno') naslov = `Važna nadogradnja na ${latest_version}`;
    if (level === 'kriticno') naslov = `Prodaja zaustavljena — potrebna je verzija ${latest_version}`;
    const rokTekst = level === 'vazno' && formatRok(rok) ? `Najkasnije do ${formatRok(rok)} — nakon toga prodaja neće biti moguća.` : null;

    // ── Odgođeno: mala traka (ne kod obavijesti) ──────────────────────────────
    if (odgodeno) {
        if (level === 'obavijest') return null;
        return (
            <TouchableOpacity activeOpacity={0.8} onPress={() => setOdgodaDo(0)} style={[styles.mala, { backgroundColor: s.bg }]}>
                <Text style={[styles.malaTekst, { color: s.fg }]} numberOfLines={1}>{naslov} — dodirnite za nadogradnju</Text>
            </TouchableOpacity>
        );
    }

    // ── Prozor preko aplikacije ───────────────────────────────────────────────
    return (
        <Modal visible transparent animationType="fade" onRequestClose={() => { if (smijeOdgoditi) setOdgodaDo(Date.now() + ODGODA_MS); }}>
            <View style={styles.pozadina}>
                <View style={styles.kartica}>
                    <View style={[styles.zaglavlje, { backgroundColor: s.bg }]}>
                        <Text style={[styles.zaglavljeTekst, { color: s.fg }]}>{naslov}</Text>
                        {smijeOdgoditi && (
                            <TouchableOpacity hitSlop={12} onPress={() => setOdgodaDo(Date.now() + ODGODA_MS)}>
                                <Text style={[styles.x, { color: s.fg }]}>✕</Text>
                            </TouchableOpacity>
                        )}
                    </View>
                    {message ? <Text style={styles.tekst}>{message}</Text> : null}
                    {rokTekst ? <Text style={[styles.tekst, { color: colors.warning, fontWeight: '700' }]}>{rokTekst}</Text> : null}
                    <Text style={styles.sitno}>Trenutna verzija {pravilo.current_version}.</Text>
                    {greska ? <Text style={[styles.tekst, { color: colors.error }]}>{greska}</Text> : null}
                    {trebaDopustenje ? (
                        <>
                            <Text style={[styles.tekst, { fontWeight: '700' }]}>
                                Za nadogradnju TraveloApp treba dopuštenje za instaliranje aplikacija. Uključite ga u postavkama i vratite se.
                            </Text>
                            <TouchableOpacity style={styles.gumb} onPress={() => AppUpdate?.openInstallSettings?.().catch(() => {})}>
                                <Text style={styles.gumbTekst}>Otvori postavke</Text>
                            </TouchableOpacity>
                        </>
                    ) : (
                        <>
                            <TouchableOpacity style={styles.gumb} onPress={nadogradi}>
                                <Text style={styles.gumbTekst}>Nadogradi</Text>
                            </TouchableOpacity>
                            {!tiho && <Text style={styles.sitno}>Nakon preuzimanja potvrdite instalaciju (Instaliraj).</Text>}
                        </>
                    )}
                    {smijeOdgoditi && (
                        <TouchableOpacity style={styles.gumbSporedni} onPress={() => setOdgodaDo(Date.now() + ODGODA_MS)}>
                            <Text style={styles.gumbSporedniTekst}>Podsjeti me za 1 sat</Text>
                        </TouchableOpacity>
                    )}
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    pozadina: { flex: 1, backgroundColor: 'rgba(15, 23, 42, 0.55)', justifyContent: 'center', padding: 24 },
    kartica: { backgroundColor: colors.surface, borderRadius: 16, overflow: 'hidden', paddingBottom: 18 },
    zaglavlje: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 18, paddingVertical: 14, gap: 10, marginBottom: 6 },
    zaglavljeTekst: { flex: 1, fontSize: 17, fontWeight: '800' },
    x: { fontSize: 20, fontWeight: '800', paddingHorizontal: 4 },
    naslov: { fontSize: 20, fontWeight: '800', color: colors.primary, textAlign: 'center', marginTop: 18 },
    tekst: { fontSize: 15, color: colors.textPrimary, paddingHorizontal: 18, marginTop: 8, textAlign: 'center' },
    sitno: { fontSize: 12, color: colors.textSecondary, paddingHorizontal: 18, marginTop: 10, textAlign: 'center' },
    traka: { height: 8, backgroundColor: colors.border, borderRadius: 4, marginHorizontal: 18, marginTop: 12, overflow: 'hidden' },
    trakaPuno: { height: 8, backgroundColor: colors.primary },
    gumb: { backgroundColor: colors.primary, borderRadius: 10, paddingVertical: 14, marginHorizontal: 18, marginTop: 16, alignItems: 'center' },
    gumbTekst: { color: '#FFFFFF', fontSize: 16, fontWeight: '800' },
    gumbSporedni: { paddingVertical: 12, marginHorizontal: 18, marginTop: 6, alignItems: 'center' },
    gumbSporedniTekst: { color: colors.textSecondary, fontSize: 14, fontWeight: '600' },
    mala: { paddingHorizontal: 12, paddingVertical: 6 },
    malaTekst: { fontSize: 13, fontWeight: '700', textAlign: 'center' },
});
