import React from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSelector } from 'react-redux';
import { authData } from '../store/slices/authSlice';
import { activeGatewayFromState } from '../api/client';
import { okolinaZa } from '../api/config';

// Oznaka na vrhu svakog ekrana kad uređaj NIJE na produkciji — da se na testnom
// uređaju ne prodaje kao da je pravo. Testna je svaka okolina koja nije
// označena kao produkcija (bookingtest, ručno upisan poslužitelj…). Produkcija
// nema oznaku.
export default function OkolinaOznaka() {
    const auth = useSelector(authData);
    // Iz stanja, ne asinkrono iz baze: traka je tu već pri prvom crtanju, pa se
    // ekran ispod nje ne pomiče (prije je „skočio" kad bi se pojavila).
    const gateway = activeGatewayFromState(auth.gateway);
    if (okolinaZa(gateway)?.key === 'prod') return null;

    return (
        <View style={styles.traka}>
            <Text style={styles.tekst} numberOfLines={1}>Testno okruženje</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    traka: { paddingVertical: 3, paddingHorizontal: 12, alignItems: 'center', backgroundColor: '#FACC15' },
    tekst: { color: '#383E42', fontSize: 12, fontWeight: '800' },
});
