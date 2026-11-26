import { useEffect, useRef, useState } from 'react';
import { Modal, View, Text, TextInput, TouchableOpacity, StyleSheet } from 'react-native';
import { colors } from '../theme/colors';

// Novčanice za brzi odabir; nude se samo one koje pokrivaju račun.
const NOVCANICE = [5, 10, 20, 50, 100, 200];

const procitaj = (t) => {
    const n = Number(String(t || '').replace(/\s/g, '').replace(',', '.'));
    return Number.isFinite(n) ? n : NaN;
};
const zaokruzi = (n) => Math.round(n * 100) / 100;
const eur = (n) => `${zaokruzi(n).toFixed(2).replace('.', ',')} EUR`;

// Izračun ostatka pri gotovinskoj naplati. Potvrda izdaje i ispisuje račun,
// odustajanje vraća na prodaju bez ičega izdanog.
//
// Dok je otvoren, pozivatelj mora pauzirati fokus skrivenog polja za skener —
// inače svakih 400 ms preuzme tipkovnicu i unos iznosa nestaje.
export default function CashChangeModal({ visible, total, onConfirm, onCancel }) {
    const [unos, setUnos] = useState('');
    const inputRef = useRef(null);

    useEffect(() => {
        if (!visible) return;
        setUnos('');
        const t = setTimeout(() => inputRef.current?.focus(), 250);
        return () => clearTimeout(t);
    }, [visible]);

    const primljeno = procitaj(unos);
    const dovoljno = Number.isFinite(primljeno) && zaokruzi(primljeno) >= zaokruzi(total);
    const ostatak = dovoljno ? zaokruzi(primljeno - total) : null;
    const ponudjene = NOVCANICE.filter((n) => n >= total).slice(0, 3);

    const potvrdi = () => {
        if (dovoljno) onConfirm({ received: zaokruzi(primljeno), change: ostatak });
    };

    return (
        <Modal visible={visible} transparent animationType="fade" onRequestClose={onCancel}>
            <View style={s.overlay}>
                <View style={s.card}>
                    <Text style={s.title}>Izračunaj ostatak</Text>

                    <View style={s.red}>
                        <Text style={s.label}>Za platiti</Text>
                        <Text style={s.total}>{eur(total)}</Text>
                    </View>

                    <Text style={s.label}>Kupac daje (EUR)</Text>
                    <TextInput
                        ref={inputRef}
                        style={[s.input, !!unos && !dovoljno && s.inputError]}
                        value={unos}
                        onChangeText={(t) => setUnos(t.replace(/[^\d.,]/g, ''))}
                        keyboardType="decimal-pad"
                        returnKeyType="done"
                        onSubmitEditing={potvrdi}
                        placeholder="0,00"
                        placeholderTextColor={colors.textMuted}
                    />
                    <Text style={s.err}>{unos && !dovoljno ? 'Iznos je manji od računa.' : ' '}</Text>

                    <View style={s.brzi}>
                        <TouchableOpacity style={s.brziBtn} onPress={() => setUnos(String(zaokruzi(total)).replace('.', ','))}>
                            <Text style={s.brziText}>Točno</Text>
                        </TouchableOpacity>
                        {ponudjene.map((n) => (
                            <TouchableOpacity key={n} style={s.brziBtn} onPress={() => setUnos(String(n))}>
                                <Text style={s.brziText}>{n} €</Text>
                            </TouchableOpacity>
                        ))}
                    </View>

                    <View style={[s.ostatak, dovoljno && s.ostatakOk]}>
                        <Text style={s.ostatakLabel}>Za vratiti</Text>
                        <Text style={s.ostatakIznos}>{ostatak === null ? '—' : eur(ostatak)}</Text>
                    </View>

                    <View style={s.akcije}>
                        <TouchableOpacity style={[s.btn, s.btnGhost]} onPress={onCancel}>
                            <Text style={s.btnGhostText}>Odustani</Text>
                        </TouchableOpacity>
                        <TouchableOpacity style={[s.btn, !dovoljno && s.btnDisabled]} disabled={!dovoljno} onPress={potvrdi}>
                            <Text style={s.btnText}>Izdaj račun</Text>
                        </TouchableOpacity>
                    </View>
                </View>
            </View>
        </Modal>
    );
}

const s = StyleSheet.create({
    overlay: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', justifyContent: 'center', paddingHorizontal: 20 },
    card: { backgroundColor: colors.surface, borderRadius: 16, padding: 20 },
    title: { fontSize: 20, fontWeight: '800', color: colors.textPrimary, marginBottom: 12 },
    red: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 14 },
    label: { color: colors.textSecondary, fontSize: 14, fontWeight: '600' },
    total: { color: colors.textPrimary, fontSize: 26, fontWeight: '800' },
    input: {
        borderWidth: 1, borderColor: colors.borderStrong, borderRadius: 10, height: 58, marginTop: 6,
        paddingHorizontal: 14, fontSize: 26, fontWeight: '700', color: colors.textPrimary, backgroundColor: colors.surface,
    },
    inputError: { borderColor: colors.error },
    err: { color: colors.error, fontSize: 12, marginTop: 4, marginBottom: 6 },
    brzi: { flexDirection: 'row', marginBottom: 14 },
    brziBtn: {
        flex: 1, height: 44, marginRight: 6, borderRadius: 10, borderWidth: 1, borderColor: colors.primary,
        alignItems: 'center', justifyContent: 'center',
    },
    brziText: { color: colors.primary, fontWeight: '800', fontSize: 15 },
    ostatak: {
        borderRadius: 12, padding: 14, backgroundColor: colors.surfaceAlt,
        flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline',
    },
    ostatakOk: { backgroundColor: colors.successLight },
    ostatakLabel: { color: colors.textPrimary, fontSize: 16, fontWeight: '700' },
    ostatakIznos: { color: colors.textPrimary, fontSize: 30, fontWeight: '800' },
    akcije: { flexDirection: 'row', marginTop: 16 },
    btn: { flex: 1, height: 52, borderRadius: 10, backgroundColor: colors.success, alignItems: 'center', justifyContent: 'center', marginLeft: 8 },
    btnGhost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: colors.border, marginLeft: 0 },
    btnDisabled: { opacity: 0.4 },
    btnText: { color: colors.textOnPrimary, fontWeight: '800', fontSize: 16 },
    btnGhostText: { color: colors.textPrimary, fontWeight: '700', fontSize: 16 },
});
