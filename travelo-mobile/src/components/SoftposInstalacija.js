import React, { useCallback, useEffect, useState } from 'react';
import { AppState, NativeModules, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSelector } from 'react-redux';
import { colors } from '../theme/colors';
import { syncData } from '../store/slices/syncSlice';
import { softPosCilj } from '../services/cardPayment';
import { poruka } from './AppDialog';

// Kartično plaćanje uključeno (sredstvo plaćanja kartica preko 7pay-a), a
// odabrane SoftPOS aplikacije banke nema na uređaju → ponudi instalaciju iz
// Sunmi storea. Po povratku iz storea provjerava se ponovno; kad je aplikacija
// tu, kartica nestaje. Stoji na ekranu prijave — tamo je instaliranje i u kiosku
// dopušteno, a store se pušta samo za tu priliku (AppUpdate.openStore).
const { AppUpdate } = NativeModules;

export default function SoftposInstalacija({ osvjezi = 0 }) {
    const sync = useSelector(syncData);
    const [nedostaje, setNedostaje] = useState(null); // { paket, naziv } | null

    const karticaUkljucena = (sync.paymentMethods || []).some(
        (pm) => pm?.is_card_payment && pm?.card_provider === 'SEVENPAY' && pm?.is_active !== false,
    );

    const provjeri = useCallback(async () => {
        if (!karticaUkljucena || !AppUpdate?.isInstalled) { setNedostaje(null); return; }
        try {
            const cilj = await softPosCilj(sync.basicData?.payment_7pay);
            const ima = await AppUpdate.isInstalled(cilj.paket);
            setNedostaje(ima ? null : { paket: cilj.paket, naziv: cilj.naziv || cilj.paket });
        } catch {
            setNedostaje(null);
        }
    }, [karticaUkljucena, sync.basicData]);

    useEffect(() => {
        provjeri();
        const sub = AppState.addEventListener('change', (st) => { if (st === 'active') provjeri(); });
        return () => sub.remove();
    }, [provjeri, osvjezi]);

    if (!nedostaje) return null;

    const instaliraj = async () => {
        try {
            const kako = await AppUpdate.openStore(nedostaje.paket);
            // Store se otvorio na početnoj stranici, ne na aplikaciji.
            if (kako !== 'aplikacija') {
                poruka('Sunmi store', `U storeu potražite „${nedostaje.naziv}" i instalirajte je, pa se vratite u TraveloApp.`);
            }
        } catch (e) {
            poruka('Sunmi store', e?.message || 'Sunmi store se ne može otvoriti.');
        }
    };

    return (
        <View style={styles.kartica}>
            <Text style={styles.naslov}>Kartično plaćanje</Text>
            <Text style={styles.tekst}>Aplikacija „{nedostaje.naziv}" nije instalirana na ovom uređaju.</Text>
            <TouchableOpacity style={styles.gumb} onPress={instaliraj}>
                <Text style={styles.gumbTekst}>Instaliraj iz Sunmi storea</Text>
            </TouchableOpacity>
        </View>
    );
}

const styles = StyleSheet.create({
    kartica: { backgroundColor: colors.warningLight, borderRadius: 12, padding: 14, marginTop: 12, borderWidth: 1, borderColor: colors.warning },
    naslov: { fontSize: 15, fontWeight: '800', color: '#92400E' },
    tekst: { fontSize: 14, color: colors.textPrimary, marginTop: 4 },
    gumb: { backgroundColor: colors.warning, borderRadius: 8, paddingVertical: 12, alignItems: 'center', marginTop: 10 },
    gumbTekst: { color: '#FFFFFF', fontSize: 15, fontWeight: '800' },
});
