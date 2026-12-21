import 'react-native-get-random-values'; // crypto.getRandomValues polyfill (required by uuid)
import React, { useEffect } from 'react';
import { Provider } from 'react-redux';
import { store } from './src/store/store';
import AppNavigator from './src/navigation/AppNavigator';
import { AppDialogHost } from './src/components/AppDialog';
import { reportDeviceVersion } from './src/api/client';

export default function App() {
    // Heartbeat: pri pokretanju javi TID + verziju poslužitelju (ako je uparen;
    // inače no-op). Fire-and-forget, s malom odgodom da se app slegne.
    useEffect(() => {
        const t = setTimeout(() => { reportDeviceVersion(); }, 4000);
        // I periodično: zadnje spajanje u portalu + pravilo nadogradnje (nova,
        // možda kritična verzija) bez čekanja prijave.
        const i = setInterval(() => { reportDeviceVersion(); }, 15 * 60 * 1000);
        return () => { clearTimeout(t); clearInterval(i); };
    }, []);

    return (
        <Provider store={store}>
            <AppNavigator />
            {/* Poruke i potvrde (poruka(...)) iznad svih ekrana. */}
            <AppDialogHost />
        </Provider>
    );
}
