package sn.senelec.rgcs.fieldcollector.plugins

import android.Manifest
import android.annotation.SuppressLint
import android.content.Context
import android.location.Location
import android.location.LocationListener
import android.location.LocationManager
import android.location.OnNmeaMessageListener
import android.os.Build
import com.getcapacitor.JSObject
import com.getcapacitor.PermissionState
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.getcapacitor.annotation.Permission
import com.getcapacitor.annotation.PermissionCallback

/**
 * Plugin Capacitor Android 13+ pour GNSS multi-constellation bi-bande L1/L5
 * et lecture des trames NMEA-0183 brutes (exigence §5 p. 10 — précision 3 à 5 m).
 */
@CapacitorPlugin(
    name = "NmeaGnss",
    permissions = [
        Permission(strings = [Manifest.permission.ACCESS_FINE_LOCATION], alias = "location"),
        Permission(strings = [Manifest.permission.ACCESS_COARSE_LOCATION], alias = "coarse")
    ]
)
class NmeaGnssPlugin : Plugin() {
    private var locationManager: LocationManager? = null
    private var nmeaListener: OnNmeaMessageListener? = null
    private var locationListener: LocationListener? = null

    @PluginMethod
    fun startListening(call: PluginCall) {
        if (getPermissionState("location") != PermissionState.GRANTED) {
            requestPermissionForAlias("location", call, "locationPermsCallback")
            return
        }
        attachListeners(call)
    }

    @PermissionCallback
    private fun locationPermsCallback(call: PluginCall) {
        if (getPermissionState("location") == PermissionState.GRANTED) {
            attachListeners(call)
        } else {
            call.reject("Permission localisation précise refusée.")
        }
    }

    @SuppressLint("MissingPermission")
    private fun attachListeners(call: PluginCall) {
        val lm = context.getSystemService(Context.LOCATION_SERVICE) as LocationManager
        locationManager = lm

        nmeaListener = OnNmeaMessageListener { message, timestamp ->
            val evt = JSObject()
            evt.put("sentence", message.trim())
            evt.put("timestamp", timestamp)
            notifyListeners("nmea", evt)
        }
        locationListener = LocationListener { loc: Location ->
            val evt = JSObject()
            evt.put("lat", loc.latitude)
            evt.put("lon", loc.longitude)
            evt.put("accuracyM", loc.accuracy.toDouble())
            evt.put("altitudeM", if (loc.hasAltitude()) loc.altitude else null)
            evt.put("timestamp", loc.time)
            notifyListeners("location", evt)
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            lm.addNmeaListener(context.mainExecutor, nmeaListener!!)
        }
        lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000L, 0.5f, locationListener!!)

        val ret = JSObject()
        ret.put("started", true)
        ret.put("provider", "GPS_NMEA_L1_L5")
        call.resolve(ret)
    }

    @PluginMethod
    fun stopListening(call: PluginCall) {
        nmeaListener?.let { locationManager?.removeNmeaListener(it) }
        locationListener?.let { locationManager?.removeUpdates(it) }
        nmeaListener = null
        locationListener = null
        call.resolve(JSObject().put("stopped", true))
    }

    @PluginMethod
    fun getMicroSdTilePath(call: PluginCall) {
        val dirs = context.getExternalFilesDirs("tiles")
        val sdPath = dirs.lastOrNull { it != null }?.absolutePath ?: ""
        call.resolve(JSObject().put("path", sdPath))
    }
}
