package sn.senelec.rgcs.fieldcollector.plugins

import android.app.admin.DevicePolicyManager
import android.content.Context
import android.content.RestrictionsManager
import android.view.WindowManager
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin

/**
 * Plugin Capacitor MDM Android Enterprise (verrouillage, restrictions managées,
 * blocage capture d'écran §6.4 CDP et effacement à distance en fin de mission).
 */
@CapacitorPlugin(name = "MdmPolicy")
class MdmPolicyPlugin : Plugin() {

    override fun load() {
        super.load()
        // Interdiction capture d'écran (FLAG_SECURE) conforme §6.4 CDP
        activity?.runOnUiThread {
            activity.window.setFlags(
                WindowManager.LayoutParams.FLAG_SECURE,
                WindowManager.LayoutParams.FLAG_SECURE
            )
        }
    }

    @PluginMethod
    fun getManagedConfig(call: PluginCall) {
        val rm = context.getSystemService(Context.RESTRICTIONS_SERVICE) as RestrictionsManager
        val bundle = rm.applicationRestrictions
        val ret = JSObject()
        ret.put("apiBaseUrl", bundle.getString("api_base_url", ""))
        ret.put("arcgisPortalUrl", bundle.getString("arcgis_portal_url", ""))
        ret.put("allowExport", bundle.getBoolean("allow_export", false))
        ret.put("remoteWipe", bundle.getBoolean("remote_wipe", false))
        ret.put("maxRemoteDistanceM", bundle.getInt("max_remote_distance_m", 150))
        call.resolve(ret)
    }

    @PluginMethod
    fun lockDevice(call: PluginCall) {
        val dpm = context.getSystemService(Context.DEVICE_POLICY_SERVICE) as DevicePolicyManager
        try {
            dpm.lockNow()
            call.resolve(JSObject().put("locked", true))
        } catch (ex: SecurityException) {
            call.reject("Droits Device Owner / Profile Owner MDM requis: ${ex.message}")
        }
    }

    @PluginMethod
    fun clearAppStorage(call: PluginCall) {
        context.cacheDir.deleteRecursively()
        call.resolve(JSObject().put("cleared", true))
    }
}
