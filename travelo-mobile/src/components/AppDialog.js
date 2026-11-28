import React, { useEffect, useState } from 'react';
import { Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { colors, shadows } from '../theme/colors';

// Poruke i potvrde u dizajnu aplikacije, umjesto sistemskog Alert.alert.
//
// Poziv je isti kao Alert.alert, pa se zamjena svodi na ime funkcije:
//   poruka('Naslov', 'Tekst', [{ text: 'Odustani', style: 'cancel' },
//                              { text: 'Zatvori', style: 'destructive', onPress }]);
// Bez gumba dobiva se jedan "U redu". Više poruka zaredom čeka u redu i
// prikazuje se jedna za drugom. Prozor crta <AppDialogHost/> u korijenu
// aplikacije (App.js).

let red = [];
let slusac = null;

export function poruka(title, message, buttons) {
    red.push({
        title: title || '',
        message: message || '',
        buttons: Array.isArray(buttons) && buttons.length ? buttons : [{ text: 'U redu' }],
    });
    if (slusac) slusac(red[0]);
}

export function AppDialogHost() {
    const [trenutna, setTrenutna] = useState(red[0] || null);

    useEffect(() => {
        slusac = setTrenutna;
        if (red[0]) setTrenutna(red[0]);
        return () => { slusac = null; };
    }, []);

    const pritisni = (gumb) => {
        red.shift();
        setTrenutna(red[0] || null);
        // onPress tek nakon zatvaranja, da sljedeći prozor (npr. potvrda
        // nakon potvrde) dođe na red, a ne pod ovaj.
        if (gumb?.onPress) setTimeout(() => gumb.onPress(), 0);
    };

    if (!trenutna) return null;
    const gumbi = trenutna.buttons;
    // Strelica natrag na Androidu = "odustani" ako ga ima; kod jednog gumba
    // to je on sam (obična obavijest).
    const natrag = gumbi.find((g) => g.style === 'cancel') || (gumbi.length === 1 ? gumbi[0] : null);
    const uRedu = gumbi.length <= 2;

    return (
        <Modal visible transparent animationType="fade" onRequestClose={() => natrag && pritisni(natrag)}>
            <View style={styles.backdrop}>
                <View style={styles.card}>
                    {!!trenutna.title && <Text style={styles.title}>{trenutna.title}</Text>}
                    {!!trenutna.message && (
                        <ScrollView style={styles.messageWrap} contentContainerStyle={{ flexGrow: 0 }}>
                            <Text style={styles.message}>{trenutna.message}</Text>
                        </ScrollView>
                    )}
                    <View style={[styles.actions, uRedu ? styles.actionsRow : styles.actionsCol]}>
                        {gumbi.map((g, i) => {
                            const vrsta = g.style === 'cancel' ? 'cancel' : g.style === 'destructive' ? 'danger' : 'primary';
                            return (
                                <TouchableOpacity
                                    key={`${g.text}-${i}`}
                                    style={[styles.btn, uRedu && styles.btnRow, styles[`btn_${vrsta}`]]}
                                    onPress={() => pritisni(g)}
                                >
                                    <Text style={[styles.btnText, styles[`btnText_${vrsta}`]]}>{g.text}</Text>
                                </TouchableOpacity>
                            );
                        })}
                    </View>
                </View>
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: {
        flex: 1,
        backgroundColor: 'rgba(15, 75, 168, 0.55)',
        alignItems: 'center',
        justifyContent: 'center',
        padding: 20,
    },
    card: {
        width: '100%',
        maxWidth: 420,
        backgroundColor: colors.surface,
        borderRadius: 16,
        paddingHorizontal: 20,
        paddingTop: 22,
        paddingBottom: 18,
        ...shadows.card,
        elevation: 12,
    },
    title: {
        color: colors.primary,
        fontSize: 22,
        fontWeight: '800',
        marginBottom: 10,
    },
    messageWrap: { maxHeight: 360 },
    message: {
        color: colors.textPrimary,
        fontSize: 18,
        lineHeight: 26,
    },
    actions: { marginTop: 20 },
    actionsRow: { flexDirection: 'row', gap: 10 },
    actionsCol: { flexDirection: 'column', gap: 10 },
    btn: {
        minHeight: 56,
        borderRadius: 12,
        alignItems: 'center',
        justifyContent: 'center',
        paddingHorizontal: 12,
    },
    btnRow: { flex: 1 },
    btn_primary: { backgroundColor: colors.primary },
    btn_danger: { backgroundColor: colors.error },
    btn_cancel: { backgroundColor: colors.surface, borderWidth: 2, borderColor: colors.primary },
    btnText: { fontSize: 18, fontWeight: '700', textAlign: 'center' },
    btnText_primary: { color: colors.textOnPrimary },
    btnText_danger: { color: colors.textOnPrimary },
    btnText_cancel: { color: colors.primary },
});
