import React, { useEffect, useRef, useState } from 'react';
import { NativeEventEmitter, NativeModules, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSelector } from 'react-redux';
import { colors } from '../theme/colors';
import { authData } from '../store/slices/authSlice';
import { useUpdatePolicy } from '../services/updatePolicy';
import { getActiveGateway } from '../api/client';
import { poruka } from './AppDialog';

// Traka o novoj verziji prema pravilu s poslužitelja (portal: Sistem → Verzije
// aplikacija):
//   obavijest   — traka, operater je može zatvoriti
//   preporuceno — traka ostaje do nadogradnje
//   vazno       — traka + upozorenje pri svakoj prijavi (rok → kritično)
//   kriticno    — traka + nova prodaja zabranjena (SaleScreen / finalizeSale)
// Nadogradnju pokreće operater gumbom. Tiho (preuzmi + instaliraj) ide samo
// kad je TraveloApp vlasnik uređaja (kiosk); uređaji iz Sunmi storea dobiju
// samo uputu da nadograde kroz store.
const { AppUpdate } = NativeModules;

// Pune boje: traka stoji i na plavim (prijava) i na svijetlim ekranima, pa
// prozirna podloga nestane u plavoj pozadini.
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

export default function UpdateBanner() {
    const pravilo = useUpdatePolicy();
    const auth = useSelector(authData);
    const [zatvoreno, setZatvoreno] = useState(null);
    const [tiho, setTiho] = useState(false);
    const [rad, setRad] = useState(null); // null | { faza: 'preuzimanje'|'instalacija', posto }
    const zadnjiOperater = useRef(null);

    useEffect(() => {
        AppUpdate?.canSilentInstall?.().then((x) => setTiho(!!x)).catch(() => setTiho(false));
    }, [pravilo?.latest_version]);

    useEffect(() => {
        if (!AppUpdate) return undefined;
        const em = new NativeEventEmitter(AppUpdate);
        const a = em.addListener('AppUpdateProgress', (e) => setRad((r) => (r ? { ...r, posto: e?.percent ?? r.posto } : r)));
        const b = em.addListener('AppUpdateStatus', (e) => {
            setRad(null);
            if (e && e.ok === false) poruka('Nadogradnja', e.message || 'Instalacija nije uspjela.');
        });
        return () => { a.remove(); b.remove(); };
    }, []);

    // 'Važno': upozorenje pri svakoj prijavi operatera.
    const operater = auth.operator?.user_username || auth.operator?.username || (auth.operator ? 'da' : null);
    useEffect(() => {
        if (operater && operater !== zadnjiOperater.current && pravilo?.level === 'vazno') {
            const rok = formatRok(pravilo.rok);
            poruka(
                'Važna nadogradnja',
                `Potrebna je nadogradnja na verziju ${pravilo.latest_version}${rok ? ` najkasnije do ${rok}. Nakon toga prodaja neće biti moguća dok se uređaj ne nadogradi.` : '.'}${pravilo.message ? `\n\n${pravilo.message}` : ''}`,
            );
        }
        zadnjiOperater.current = operater;
    }, [operater, pravilo]);

    if (!pravilo) return null;
    const { level, latest_version, message, rok, file } = pravilo;
    if (level === 'obavijest' && zatvoreno === latest_version) return null;
    const s = STIL[level] || STIL.obavijest;

    const nadogradi = () => {
        if (!file?.name) { poruka('Nadogradnja', 'Za ovu verziju nije objavljen APK.'); return; }
        poruka(
            'Nadogradnja',
            `Preuzeti i instalirati verziju ${latest_version}? Aplikacija će se nakon instalacije sama ponovno pokrenuti. Otvorena smjena i računi ostaju sačuvani.`,
            [
                { text: 'Odustani', style: 'cancel' },
                {
                    text: 'Nadogradi', onPress: async () => {
                        try {
                            setRad({ faza: 'preuzimanje', posto: 0 });
                            // Adresa APK-a dolazi s poslužitelja (Spaces na produkciji);
                            // putanja bez domene ide na domenu gatewaya (test).
                            const gw = await getActiveGateway();
                            const izvor = (String(gw).match(/^(https?:\/\/[^/]+)/) || [])[1] || gw;
                            const url = /^https?:\/\//i.test(file.url || '')
                                ? file.url
                                : `${izvor}${file.url || `/mobile-updates/${encodeURIComponent(file.name)}`}`;
                            const put = await AppUpdate.download(url, file.sha256 || null, file.name);
                            setRad({ faza: 'instalacija', posto: 100 });
                            await AppUpdate.install(put);
                        } catch (e) {
                            setRad(null);
                            poruka('Nadogradnja', e?.message || 'Nadogradnja nije uspjela.');
                        }
                    },
                },
            ],
        );
    };

    let naslov = `Dostupna je nova verzija ${latest_version}`;
    if (level === 'vazno') naslov = `Važna nadogradnja na ${latest_version}${formatRok(rok) ? ` — do ${formatRok(rok)}` : ''}`;
    if (level === 'kriticno') naslov = `Prodaja zaustavljena — potrebna je verzija ${latest_version}`;

    let gumb = null;
    if (rad) {
        gumb = <Text style={[styles.status, { color: s.fg }]}>{rad.faza === 'preuzimanje' ? `Preuzimanje ${rad.posto}%` : 'Instalacija…'}</Text>;
    } else if (tiho) {
        gumb = (
            <TouchableOpacity style={[styles.btn, { borderColor: s.fg }]} onPress={nadogradi}>
                <Text style={[styles.btnText, { color: s.fg }]}>Nadogradi</Text>
            </TouchableOpacity>
        );
    }

    return (
        <View style={[styles.traka, { backgroundColor: s.bg }]}>
            <View style={{ flex: 1 }}>
                <Text style={[styles.naslov, { color: s.fg }]}>{naslov}</Text>
                {message ? <Text style={[styles.tekst, { color: s.fg }]} numberOfLines={2}>{message}</Text> : null}
                {!tiho ? <Text style={[styles.tekst, { color: s.fg }]}>Nadogradite aplikaciju kroz Sunmi store.</Text> : null}
            </View>
            {gumb}
            {level === 'obavijest' && !rad ? (
                <TouchableOpacity onPress={() => setZatvoreno(latest_version)} hitSlop={10} style={styles.x}>
                    <Text style={[styles.btnText, { color: s.fg }]}>✕</Text>
                </TouchableOpacity>
            ) : null}
        </View>
    );
}

const styles = StyleSheet.create({
    traka: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, paddingVertical: 8, gap: 8 },
    naslov: { fontSize: 14, fontWeight: '700' },
    tekst: { fontSize: 12, marginTop: 2 },
    btn: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 10, paddingVertical: 6 },
    btnText: { fontSize: 13, fontWeight: '700' },
    status: { fontSize: 12, fontWeight: '700' },
    x: { paddingHorizontal: 4 },
});
