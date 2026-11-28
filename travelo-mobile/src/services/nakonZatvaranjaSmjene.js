import { syncPendingSalesThunk } from '../store/slices/salesSlice';
import { syncPendingShiftsThunk } from '../store/slices/shiftsSlice';
import { syncAllThunk } from '../store/slices/syncSlice';

// Nakon zatvaranja smjene (ručnog ili automatskog): zaostale prodaje i smjene
// odu u sustav, a podaci se osvježe za sljedeću smjenu.
//
// Ide u pozadini — operater ne čeka na ekranu. Thunkovi rade dalje i nakon
// odjave (token je uređajev, ne operaterov), a cijelo osvježavanje (plovidbeni
// red, kupci, adresar) zna potrajati i nije uvjet za odjavu. Bez mreže
// zaostalo ostaje lokalno i ode pri sljedećoj prilici (periodično guranje).
export function posaljiIOsvjeziUPozadini(dispatch) {
    (async () => {
        try {
            await dispatch(syncPendingSalesThunk());
            await dispatch(syncPendingShiftsThunk());
            await dispatch(syncAllThunk());
        } catch (e) {
            // tiho — vidi gore
        }
    })();
}
