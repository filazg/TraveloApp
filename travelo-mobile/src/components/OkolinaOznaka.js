import React, { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useSelector } from 'react-redux';
import { authData } from '../store/slices/authSlice';
import { getActiveGateway } from '../api/client';
import { okolinaZa } from '../api/config';

// Oznaka okoline na vrhu svakog ekrana kad uređaj NIJE na produkciji — da se na
// testnom uređaju (ili ručno upisanom poslužitelju) ne prodaje kao da je pravo.
// Produkcija nema oznaku.
export default function OkolinaOznaka() {
    const auth = useSelector(authData);
    const [gateway, setGateway] = useState(null);

    useEffect(() => {
        let ziv = true;
        getActiveGateway().then((g) => { if (ziv) setGateway(g); }).catch(() => {});
        return () => { ziv = false; };
    }, [auth.gateway, auth.token]);

    if (!gateway) return null;
    const o = okolinaZa(gateway);
    if (o?.key === 'prod') return null;
    const host = (String(gateway).match(/^https?:\/\/([^/]+)/) || [])[1] || gateway;
    const tekst = o?.key === 'test' ? 'TESTNA OKOLINA' : `RUČNI POSLUŽITELJ · ${host}`;

    return (
        <View style={[styles.traka, o?.key === 'test' ? styles.test : styles.rucno]}>
            <Text style={styles.tekst} numberOfLines={1}>{tekst}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    traka: { paddingVertical: 3, paddingHorizontal: 12, alignItems: 'center' },
    test: { backgroundColor: '#EA580C' },
    rucno: { backgroundColor: '#7C3AED' },
    tekst: { color: '#FFFFFF', fontSize: 12, fontWeight: '800', letterSpacing: 1 },
});
