import React from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { colors } from '../theme/colors';

// Puni ekran za radnje koje traju (ispis, slanje): isti izgled kao "ISPIS U
// TIJEKU" u prodaji. Ekran ispod ne prima dodire dok je prikazan.
export default function LoadingOverlay({ title, label }) {
    return (
        <View style={styles.full}>
            <View style={styles.content}>
                <ActivityIndicator size="large" color={colors.textOnPrimary} />
                <Text style={[styles.bigLine, { marginTop: 24 }]}>{title}</Text>
                {!!label && <Text style={styles.line}>{label}</Text>}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    full: {
        position: 'absolute',
        top: 0, left: 0, right: 0, bottom: 0,
        zIndex: 1000, elevation: 20,
        alignItems: 'center', justifyContent: 'center',
        backgroundColor: colors.primaryDark,
    },
    content: { alignItems: 'center', paddingHorizontal: 24 },
    bigLine: { color: colors.textOnPrimary, fontSize: 28, fontWeight: '800', marginVertical: 8, textAlign: 'center' },
    line: { color: colors.textOnPrimary, fontSize: 22, marginVertical: 4, textAlign: 'center' },
});
