import React, { useEffect, useState } from 'react';
import {
    KeyboardAvoidingView,
    Modal,
    Platform,
    ScrollView,
    StyleSheet,
    Text,
    TextInput,
    TouchableOpacity,
    View,
} from 'react-native';
import { useDispatch, useSelector } from 'react-redux';
import { allowAutoPair, authData, autoPairThunk, clearError, pairTerminalThunk } from '../store/slices/authSlice';
import { syncBasicDataThunk } from '../store/slices/syncSlice';
import { DEFAULT_GATEWAY_URL, OKOLINE, okolinaZa } from '../api/config';
import { storage, reportDeviceVersion } from '../api/client';
import { colors, shadows } from '../theme/colors';
import LoadingOverlay from '../components/LoadingOverlay';
import { poruka } from '../components/AppDialog';

export default function PairingScreen() {
    const dispatch = useDispatch();
    const auth = useSelector(authData);
    const [gateway, setGateway] = useState(auth.gateway || DEFAULT_GATEWAY_URL);
    // Izbor okoline: test / produkcija, ili ručni unos (lokalni razvoj i sl.).
    const [izbor, setIzbor] = useState(() => okolinaZa(auth.gateway || DEFAULT_GATEWAY_URL)?.key || 'rucno');
    const [popisOtvoren, setPopisOtvoren] = useState(false);
    const odaberi = (key) => {
        setIzbor(key);
        const o = OKOLINE.find((x) => x.key === key);
        if (o) setGateway(o.url);
        else if (okolinaZa(gateway)) setGateway('');
        setPopisOtvoren(false);
    };
    const nazivIzbora = OKOLINE.find((o) => o.key === izbor)?.label || 'Ručni unos';
    // TID zna doći iz zero-touch provjere: SN je prepoznat, ali uređaj nije
    // označen za automatsko uparivanje pa se traži samo OTP.
    const [tid, setTid] = useState(auth.suggestedTid || '');
    const [otp, setOtp] = useState('');

    useEffect(() => {
        if (auth.suggestedTid) setTid((prev) => prev || auth.suggestedTid);
    }, [auth.suggestedTid]);

    useEffect(() => {
        if (auth.error) {
            poruka('Pairing', auth.error, [
                { text: 'OK', onPress: () => dispatch(clearError()) },
            ]);
        }
    }, [auth.error, dispatch]);

    // Ručno pokretanje zero-touch provjere — koristi se kad se serijski broj
    // uređaja u međuvremenu upiše ili ispravi u portalu.
    const onRetryAuto = async () => {
        // Prvo spremi upisani poslužitelj, inače provjera ide na stari.
        if (gateway) await storage.setGateway(gateway);
        dispatch(allowAutoPair());
        const res = await dispatch(autoPairThunk());
        if (res.payload?.mode !== 'auto') {
            poruka('Uparivanje', 'Uređaj nije označen za automatsko uparivanje. Upišite TID i OTP.');
        }
    };

    const onSubmit = async () => {
        if (!tid || !otp || !gateway) return;
        const res = await dispatch(pairTerminalThunk({ tid, otp, gatewayUrl: gateway }));
        if (res.meta.requestStatus === 'fulfilled') {
            // Pull master data right after successful pairing.
            await dispatch(syncBasicDataThunk());
            // Pravilo nadogradnje s NOVOG poslužitelja — zapamćeno je s onog na
            // koji je uređaj bio uparen prije (druga adresa APK-a, druga verzija).
            reportDeviceVersion();
        }
    };

    return (
        <KeyboardAvoidingView
            style={styles.wrap}
            behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        >
            <ScrollView contentContainerStyle={styles.scroll} keyboardShouldPersistTaps="handled">
                <Text style={styles.logo}>Travelo Mobile</Text>
                <Text style={[styles.subtitle, !auth.serial && styles.subtitleAlone]}>Uparivanje uređaja</Text>
                {!!auth.serial && (
                    <Text style={styles.serial}>Serijski broj: {auth.serial}</Text>
                )}

                <View style={styles.form}>
                    <Text style={styles.label}>Poslužitelj</Text>
                    <TouchableOpacity style={[styles.input, styles.izbor]} onPress={() => setPopisOtvoren(true)}>
                        <View style={{ flex: 1 }}>
                            <Text style={styles.izborNaziv}>{nazivIzbora}</Text>
                            {izbor !== 'rucno' && <Text style={styles.izborUrl}>{gateway}</Text>}
                        </View>
                        <Text style={styles.izborStrelica}>▾</Text>
                    </TouchableOpacity>
                    {izbor === 'rucno' && (
                        <TextInput
                            style={[styles.input, { marginTop: 8 }]}
                            placeholder="http://localhost:5100"
                            value={gateway}
                            onChangeText={setGateway}
                            autoCapitalize="none"
                            autoCorrect={false}
                            keyboardType="url"
                        />
                    )}

                    <Text style={styles.label}>TID</Text>
                    <TextInput
                        style={styles.input}
                        placeholder="Terminal ID"
                        value={tid}
                        onChangeText={setTid}
                        autoCapitalize="characters"
                        autoCorrect={false}
                    />

                    <Text style={styles.label}>OTP</Text>
                    <TextInput
                        style={styles.input}
                        placeholder="Jednokratni kod"
                        value={otp}
                        onChangeText={setOtp}
                        autoCapitalize="none"
                        secureTextEntry
                    />

                    <TouchableOpacity
                        style={[styles.btn, (!tid || !otp || !gateway || auth.pairing) && styles.btnDisabled]}
                        onPress={onSubmit}
                        disabled={!tid || !otp || !gateway || auth.pairing}
                    >
                        <Text style={styles.btnText}>Upari uređaj</Text>
                    </TouchableOpacity>

                    <TouchableOpacity
                        style={[styles.btnGhost, auth.autoPairing && styles.btnDisabled]}
                        onPress={onRetryAuto}
                        disabled={auth.autoPairing}
                    >
                        <Text style={styles.btnGhostText}>Pokušaj automatsko uparivanje</Text>
                    </TouchableOpacity>
                </View>
            </ScrollView>
            <Modal visible={popisOtvoren} transparent animationType="fade" onRequestClose={() => setPopisOtvoren(false)}>
                <TouchableOpacity style={styles.popisPozadina} activeOpacity={1} onPress={() => setPopisOtvoren(false)}>
                    <View style={styles.popis}>
                        {[...OKOLINE, { key: 'rucno', label: 'Ručni unos', url: 'npr. lokalni poslužitelj' }].map((o) => (
                            <TouchableOpacity key={o.key} style={[styles.popisStavka, izbor === o.key && styles.popisOdabrano]} onPress={() => odaberi(o.key)}>
                                <Text style={styles.izborNaziv}>{o.label}</Text>
                                <Text style={styles.izborUrl}>{o.url}</Text>
                            </TouchableOpacity>
                        ))}
                    </View>
                </TouchableOpacity>
            </Modal>
            {(auth.pairing || auth.autoPairing) && (
                <LoadingOverlay title="UPARIVANJE" label={auth.autoPairing ? 'Automatsko uparivanje' : 'Provjera TID-a i OTP-a'} />
            )}
        </KeyboardAvoidingView>
    );
}

const styles = StyleSheet.create({
    wrap: { flex: 1, backgroundColor: colors.bg },
    scroll: { flexGrow: 1, justifyContent: 'center', padding: 24 },
    logo: { fontSize: 32, fontWeight: '800', color: colors.primary, textAlign: 'center' },
    subtitle: { fontSize: 15, color: colors.textSecondary, textAlign: 'center', marginTop: 4, marginBottom: 8 },
    subtitleAlone: { marginBottom: 32 },
    serial: { fontSize: 13, color: colors.textSecondary, textAlign: 'center', marginBottom: 24 },
    form: {
        backgroundColor: colors.surface, padding: 20, borderRadius: 12,
        borderWidth: 1, borderColor: colors.border,
        ...shadows.card,
    },
    izbor: { flexDirection: 'row', alignItems: 'center' },
    izborNaziv: { fontSize: 16, fontWeight: '600', color: colors.textPrimary },
    izborUrl: { fontSize: 12, color: colors.textSecondary, marginTop: 2 },
    izborStrelica: { fontSize: 18, color: colors.textSecondary, marginLeft: 8 },
    popisPozadina: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'center', padding: 24 },
    popis: { backgroundColor: colors.surface, borderRadius: 12, overflow: 'hidden' },
    popisStavka: { paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: colors.border },
    popisOdabrano: { backgroundColor: colors.primaryAlpha },
    label: { color: colors.textSecondary, fontSize: 13, fontWeight: '600', marginBottom: 6, marginTop: 12 },
    input: {
        backgroundColor: colors.surface,
        color: colors.textPrimary,
        paddingHorizontal: 14,
        paddingVertical: 12,
        borderRadius: 8,
        fontSize: 16,
        borderWidth: 1,
        borderColor: colors.border,
    },
    btn: {
        marginTop: 24,
        backgroundColor: colors.primary,
        paddingVertical: 16,
        borderRadius: 8,
        alignItems: 'center',
    },
    btnGhost: {
        marginTop: 12,
        paddingVertical: 14,
        borderRadius: 8,
        alignItems: 'center',
        borderWidth: 1,
        borderColor: colors.border,
    },
    btnGhostText: { color: colors.primary, fontWeight: '600', fontSize: 15 },
    btnDisabled: { opacity: 0.5 },
    btnText: { color: colors.textOnPrimary, fontWeight: '700', fontSize: 16 },
});
