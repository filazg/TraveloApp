import { Alert, IconButton, Snackbar } from "@mui/material";
import CloseIcon from "@mui/icons-material/Close";
import { useDispatch, useSelector } from "react-redux";
import { allAppData, resetStateData } from "../../store/appSlice";
import { useEffect, useRef } from "react";
import { useState } from "react";


export default function InformationComponent() {
    const dispatch = useDispatch()
    const appData = useSelector(allAppData);
    const [open, setOpen] = useState(false)
    // Tajmer prethodne poruke ne smije zatvoriti novu (osobito ne trajnu).
    const timerRef = useRef(null)

    const handleClose = async()=>{
        clearTimeout(timerRef.current)
        await dispatch(resetStateData({path:'alertData'}))
        setOpen(false)
    }
    useEffect(()=>{
        console.log('PROMJENA MESSAGEA', appData.alertData)
        clearTimeout(timerRef.current)
        if(appData.alertData?.message){
            setOpen(true)
            // persist: poruka koju blagajnik mora pročitati (npr. novac vraćen
            // na karticu, a storno nije spremljen) — ostaje dok je ne zatvori.
            if (!appData.alertData.persist) timerRef.current = setTimeout(handleClose, 3000);
        }else{
            setOpen(false)
        }
    },[appData.alertData])

    useEffect(() => () => clearTimeout(timerRef.current), [])


    const state= {
        vertical: 'top',
        horizontal: 'center',
      }
      const { vertical, horizontal} = state;

    return (
        <>
            <Snackbar
                anchorOrigin={{ vertical, horizontal }}
                open={open}
            >
                <Alert
                    severity={appData.alertData.severity}
                    variant={appData.alertData.persist ? "filled" : "standard"}
                    action={
                        <IconButton
                            aria-label="close"
                            color="inherit"
                            size="small"
                            onClick={handleClose}
                        >
                            <CloseIcon fontSize="small" />
                        </IconButton>
                    }
                    sx={{ mb: 2, maxWidth: 720 }}
                >
                    {appData.alertData.message}
                </Alert>
                </Snackbar>
        </>
    );
}
