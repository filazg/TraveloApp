package com.traveloapp.boat.kiosk

import android.app.admin.DeviceAdminReceiver

// Prijemnik upravitelja uređaja. Sam ne radi ništa — postoji da bi se aplikacija
// jednom mogla postaviti za vlasnika uređaja (adb shell dpm set-device-owner
// com.traveloapp.boat/.kiosk.KioskAdminReceiver), što omogućuje kiosk način.
class KioskAdminReceiver : DeviceAdminReceiver()
