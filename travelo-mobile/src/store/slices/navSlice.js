import { createSlice } from '@reduxjs/toolkit';
import { logoutOperator, setOperator } from './authSlice';

// Top-level section the operator is in, after login.
//   null — main menu
//   'voyage' — plovidba flow (line → voyage → sale/validate)
//   'shifts' — zaključci smjena
//   'documents' — dokumenti
const navSlice = createSlice({
    name: 'nav',
    initialState: { section: null },
    reducers: {
        setSection(state, action) { state.section = action.payload; },
        resetSection(state) { state.section = null; },
    },
    // Svaka prijava počinje od glavnog izbornika. Bez ovoga je operater nakon
    // odjave (npr. zatvaranjem smjene) i nove prijave ostajao na ekranu na
    // kojem je prethodni rad završio.
    extraReducers: (b) => {
        b.addCase(setOperator, (state) => { state.section = null; });
        b.addCase(logoutOperator, (state) => { state.section = null; });
    },
});

export const { setSection, resetSection } = navSlice.actions;
export const navData = (state) => state.nav;
export default navSlice.reducer;
