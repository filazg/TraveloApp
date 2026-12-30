import { createAsyncThunk, createSlice } from '@reduxjs/toolkit';
import api, { storage } from '../../api/client';
import { ENDPOINTS } from '../../api/config';
import { getDeviceSerialNumber } from '../../device/printer';

// Zero-touch uparivanje — uređaj bez tokena javi svoj serijski broj i, ako je
// naplatni uređaj označen za automatsko uparivanje, odmah dobije token bez
// unosa TID-a i OTP-a. Sve ostalo (nepoznat SN, nema zastavice, nema mreže)
// završi na ekranu za ručno uparivanje; ako je SN prepoznat, TID se predpuni.
export const autoPairThunk = createAsyncThunk(
    'auth/autoPair',
    async (_, { rejectWithValue }) => {
        // Uređaj koji je već uparen ne smije se preupariti po serijskom broju:
        // odgovor bi prepisao spremljeni TID i token TID-om iz portala (onim
        // uz koji je upisan SN), pa bi ručno uparen uređaj tiho prešao na
        // drugi naplatni uređaj, a njegove otvorene smjene ostale pod starim.
        const postojeci = await storage.getToken();
        // Poslužitelj na koji provjera ide — ekran uparivanja ga spremi prije
        // poziva. Vraća se u stanje jer iz njega čita traka „Testno okruženje".
        const gateway = await storage.getGateway();
        if (postojeci) {
            return { mode: 'existing', serial: null, token: postojeci, tid: (await storage.getTid()) || null, gateway };
        }
        const serial = await getDeviceSerialNumber();
        if (!serial) return { mode: 'manual', serial: null, tid: null, gateway };
        try {
            const resp = await api.post(
                ENDPOINTS.terminalCheckPairing,
                { serial_number: serial },
                { headers: { skipAuth: true } },
            );
            const body = resp.data?.data || resp.data || {};
            if (body.mode === 'auto' && body.token) {
                await storage.setToken(body.token);
                if (body.refresh_token) await storage.setRefreshToken(body.refresh_token);
                await storage.setTid(body.tid);
                return { mode: 'auto', serial, token: body.token, tid: body.tid || null, gateway };
            }
            return { mode: 'manual', serial, tid: body.tid || null, gateway };
        } catch (err) {
            // Offline ili greška poslužitelja — ne blokiramo, idemo na ručno.
            console.log('autoPair:', err?.message || err);
            return rejectWithValue({ serial, gateway });
        }
    }
);

// Pairing — POST /terminal_auth/login/terminalLogin with {tid, otp}.
// Gateway wraps the auth main service and returns {status, data:{token, msg}}.
export const pairTerminalThunk = createAsyncThunk(
    'auth/pairTerminal',
    async ({ tid, otp, gatewayUrl }, { rejectWithValue }) => {
        try {
            if (gatewayUrl) await storage.setGateway(gatewayUrl);
            const resp = await api.post(ENDPOINTS.terminalLogin, { tid, otp }, { headers: { skipAuth: true } });
            // Gateway strips outer {status, data} wrapper for main services, so body = {msg, token}.
            // On failure, HTTP status stays 200 but token is missing and msg has reason.
            const body = resp.data?.data || resp.data || {};
            if (!body.token) {
                return rejectWithValue({ message: body.msg || 'Pairing nije uspio' });
            }
            await storage.setToken(body.token);
            if (body.refresh_token) await storage.setRefreshToken(body.refresh_token);
            await storage.setTid(tid);
            return { token: body.token, tid };
        } catch (err) {
            return rejectWithValue({ message: err.response?.data?.msg || err.message });
        }
    }
);

// Kredencijali uređaja istekli — novi OTP za ISTI TID. TID se uzima iz
// spremljenih podataka, ne upisuje se: tako uređaj ne može dobiti token nekog
// drugog uređaja. Mijenjaju se samo tokeni; TID, prodaje i smjene ostaju.
export const reauthWithOtpThunk = createAsyncThunk(
    'auth/reauthWithOtp',
    async ({ otp }, { rejectWithValue }) => {
        const otpClean = String(otp || '').trim();
        if (!otpClean) return rejectWithValue({ message: 'Upiši OTP.' });
        const tid = await storage.getTid();
        if (!tid) return rejectWithValue({ message: 'Uređaj nije uparen — potrebno je puno uparivanje.' });
        try {
            const resp = await api.post(ENDPOINTS.terminalLogin, { tid, otp: otpClean }, { headers: { skipAuth: true } });
            const body = resp.data?.data || resp.data || {};
            if (!body.token) return rejectWithValue({ message: body.msg || 'OTP nije prihvaćen.' });
            await storage.setToken(body.token);
            if (body.refresh_token) await storage.setRefreshToken(body.refresh_token);
            return { token: body.token, tid };
        } catch (err) {
            const msg = err.response?.data?.msg || err.response?.data?.message;
            return rejectWithValue({ message: msg || (err.response ? 'Prijava nije uspjela.' : 'Poslužitelj nije dostupan — provjeri mrežu.') });
        }
    }
);

export const unpairTerminalThunk = createAsyncThunk(
    'auth/unpairTerminal',
    async () => {
        await storage.clearToken();
        await storage.clearRefreshToken();
        return true;
    }
);

export const restoreTokenThunk = createAsyncThunk(
    'auth/restoreToken',
    async () => {
        const token = await storage.getToken();
        const gateway = await storage.getGateway();
        const tid = await storage.getTid();
        return { token: token || null, gateway, tid: tid || null };
    }
);

const authSlice = createSlice({
    name: 'auth',
    initialState: {
        token: null,
        gateway: null,
        tid: null,
        booting: true,
        pairing: false,
        error: null,
        // Zero-touch: SN uređaja, TID predložen po SN-u i je li provjera obavljena.
        serial: null,
        suggestedTid: null,
        autoPairing: false,
        autoPairChecked: false,
        // Postavlja se kad operater sam odpari uređaj — tada ne pokušavamo
        // automatsko uparivanje dok ga ručno ne zatraži.
        autoPairSuppressed: false,
        // Operator-level login (set in-memory after basic_data sync; not persisted).
        operator: null,
        // Kredencijali uređaja istekli — otvoren prozor za novi OTP.
        sessionExpired: false,
        reauthing: false,
        reauthError: null,
    },
    reducers: {
        setOperator(state, action) {
            state.operator = action.payload;
        },
        logoutOperator(state) {
            state.operator = null;
        },
        clearError(state) {
            state.error = null;
        },
        allowAutoPair(state) {
            state.autoPairSuppressed = false;
        },
        setSessionExpired(state, action) {
            state.sessionExpired = !!action.payload;
            if (!action.payload) state.reauthError = null;
        },
    },
    extraReducers: (builder) => {
        builder
            .addCase(restoreTokenThunk.fulfilled, (s, a) => {
                s.token = a.payload.token;
                s.gateway = a.payload.gateway;
                s.tid = a.payload.tid;
                s.booting = false;
            })
            .addCase(restoreTokenThunk.rejected, (s) => { s.booting = false; })
            .addCase(autoPairThunk.pending, (s) => { s.autoPairing = true; })
            .addCase(autoPairThunk.fulfilled, (s, a) => {
                s.autoPairing = false;
                s.autoPairChecked = true;
                s.serial = a.payload.serial;
                s.gateway = a.payload.gateway;
                if (a.payload.mode === 'auto' || a.payload.mode === 'existing') {
                    s.token = a.payload.token;
                    s.tid = a.payload.tid;
                } else {
                    s.suggestedTid = a.payload.tid;
                }
            })
            .addCase(autoPairThunk.rejected, (s, a) => {
                s.autoPairing = false;
                s.autoPairChecked = true;
                s.serial = a.payload?.serial || null;
                if (a.payload?.gateway) s.gateway = a.payload.gateway;
            })
            .addCase(pairTerminalThunk.pending, (s) => { s.pairing = true; s.error = null; })
            .addCase(pairTerminalThunk.fulfilled, (s, a) => {
                s.pairing = false;
                s.token = a.payload.token;
                if (a.meta?.arg?.gatewayUrl) s.gateway = a.meta.arg.gatewayUrl;
                s.tid = a.payload.tid;
            })
            .addCase(pairTerminalThunk.rejected, (s, a) => {
                s.pairing = false;
                s.error = a.payload?.message || 'Greška';
            })
            .addCase(reauthWithOtpThunk.pending, (s) => { s.reauthing = true; s.reauthError = null; })
            .addCase(reauthWithOtpThunk.fulfilled, (s, a) => {
                s.reauthing = false;
                s.sessionExpired = false;
                s.token = a.payload.token;
            })
            .addCase(reauthWithOtpThunk.rejected, (s, a) => {
                s.reauthing = false;
                s.reauthError = a.payload?.message || 'Prijava nije uspjela.';
            })
            .addCase(unpairTerminalThunk.fulfilled, (s) => {
                s.token = null;
                s.operator = null;
                // Nakon ručnog odparivanja ne uparujemo ponovno automatski —
                // inače se ekran za uparivanje ne bi mogao ni otvoriti. Operater
                // ga može pokrenuti gumbom na tom ekranu.
                s.autoPairChecked = true;
                s.autoPairSuppressed = true;
            });
    },
});

export const { setOperator, logoutOperator, clearError, allowAutoPair, setSessionExpired } = authSlice.actions;
export const authData = (state) => state.auth;
export default authSlice.reducer;
