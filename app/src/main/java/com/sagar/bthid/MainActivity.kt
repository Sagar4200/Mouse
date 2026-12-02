package com.sagar.bthid

import android.Manifest
import android.annotation.SuppressLint
import android.bluetooth.*
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.os.Environment
import android.provider.Settings
import android.view.inputmethod.InputMethodManager
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.content.FileProvider
import org.json.JSONArray
import org.json.JSONObject
import java.io.File
import java.io.FileOutputStream
import java.net.HttpURLConnection
import java.net.URL
import java.util.concurrent.Executors

class MainActivity : AppCompatActivity() {

    private val GITHUB_OWNER = "Sagar4200"
    private val GITHUB_REPO = "Mouse"

    private lateinit var webView: WebView
    private var btAdapter: BluetoothAdapter? = null
    private var hidDevice: BluetoothHidDevice? = null
    private var hostDevice: BluetoothDevice? = null
    private var isHidRegistered = false
    private val ioExecutor = Executors.newCachedThreadPool()
    private val hidExecutor = Executors.newSingleThreadExecutor()

    private val hidDescriptor = byteArrayOf(
        // Report ID 1: Standard Keyboard
        0x05, 0x01, 0x09, 0x06, 0xA1.toByte(), 0x01,
        0x85.toByte(), 0x01,
        0x05, 0x07, 0x19, 0xE0.toByte(), 0x29, 0xE7.toByte(),
        0x15, 0x00, 0x25, 0x01, 0x75, 0x01, 0x95.toByte(), 0x08, 0x81.toByte(), 0x02,
        0x95.toByte(), 0x01, 0x75, 0x08, 0x81.toByte(), 0x01,
        0x95.toByte(), 0x06, 0x75, 0x08, 0x15, 0x00, 0x25, 0x65,
        0x05, 0x07, 0x19, 0x00, 0x29, 0x65, 0x81.toByte(), 0x00,
        0xC0.toByte(),

        // Report ID 2: Mouse + Wheel
        0x05, 0x01, 0x09, 0x02, 0xA1.toByte(), 0x01,
        0x85.toByte(), 0x02,
        0x09, 0x01, 0xA1.toByte(), 0x00,
        0x05, 0x09, 0x19, 0x01, 0x29, 0x03,
        0x15, 0x00, 0x25, 0x01, 0x95.toByte(), 0x03, 0x75, 0x01, 0x81.toByte(), 0x02,
        0x95.toByte(), 0x01, 0x75, 0x05, 0x81.toByte(), 0x01,
        0x05, 0x01, 0x09, 0x30, 0x09, 0x31, 0x09, 0x38,
        0x15, 0x81.toByte(), 0x25, 0x7F, 0x75, 0x08, 0x95.toByte(), 0x03, 0x81.toByte(), 0x06,
        0xC0.toByte(), 0xC0.toByte(),

        // Report ID 3: Consumer Media Control
        0x05, 0x0C, 0x09, 0x01, 0xA1.toByte(), 0x01,
        0x85.toByte(), 0x03,
        0x15, 0x00, 0x25, 0x01, 0x75, 0x01, 0x95.toByte(), 0x08,
        0x09, 0xCD.toByte(),
        0x09, 0xB5.toByte(),
        0x09, 0xB6.toByte(),
        0x09, 0xE2.toByte(),
        0x09, 0xE9.toByte(),
        0x09, 0xEA.toByte(),
        0x09, 0xB7.toByte(),
        0x09, 0x23,
        0x81.toByte(), 0x02,
        0xC0.toByte()
    )

    private val permissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { perms ->
        if (perms.values.all { it }) {
            initBluetoothHidIfNeeded()
            notifyWeb("BT_STATUS", "Permissions Granted - Ready")
        } else {
            notifyWeb("BT_STATUS", "Bluetooth Permission Denied")
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        val btManager = getSystemService(Context.BLUETOOTH_SERVICE) as BluetoothManager
        btAdapter = btManager.adapter

        webView = WebView(this).apply {
            settings.javaScriptEnabled = true
            settings.domStorageEnabled = true
            isFocusable = true
            isFocusableInTouchMode = true
            webChromeClient = WebChromeClient()
            webViewClient = object : WebViewClient() {
                override fun onPageFinished(view: WebView?, url: String?) {
                    requestBluetoothPermissionsImmediately()
                    syncConnectionStateToWeb()
                    checkGithubUpdate(silent = true)
                }
            }
            addJavascriptInterface(HidJsBridge(), "AndroidBridge")
            loadUrl("file:///android_asset/index.html")
        }
        setContentView(webView)
    }

    override fun onResume() {
        super.onResume()
        if (hasBtPermissions()) {
            initBluetoothHidIfNeeded()
            syncConnectionStateToWeb()
        }
    }

    // Do NOT disconnect HID when switching apps or turning screen off
    override fun onDestroy() {
        super.onDestroy()
        ioExecutor.shutdownNow()
        hidExecutor.shutdown()
    }

    private fun hasBtPermissions(): Boolean {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return true
        return listOf(
            Manifest.permission.BLUETOOTH_CONNECT,
            Manifest.permission.BLUETOOTH_SCAN,
            Manifest.permission.BLUETOOTH_ADVERTISE
        ).all { ContextCompat.checkSelfPermission(this, it) == PackageManager.PERMISSION_GRANTED }
    }

    @SuppressLint("MissingPermission")
    private fun syncConnectionStateToWeb() {
        val activeHost = hostDevice ?: hidDevice?.connectedDevices?.firstOrNull()
        if (activeHost != null) {
            hostDevice = activeHost
            notifyWeb("BT_CONNECTED", activeHost.name ?: "Connected Device")
        } else if (isHidRegistered) {
            notifyWeb("BT_STATUS", "HID Service Active")
        }
    }

    private fun getCurrentVersionCode(): Int {
        return try {
            val info = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                packageManager.getPackageInfo(packageName, PackageManager.PackageInfoFlags.of(0))
            } else {
                @Suppress("DEPRECATION")
                packageManager.getPackageInfo(packageName, 0)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode.toInt()
            else @Suppress("DEPRECATION") info.versionCode
        } catch (_: Exception) {
            1
        }
    }

    private fun checkGithubUpdate(silent: Boolean) {
        ioExecutor.execute {
            try {
                val urlStr = "https://github.com/$GITHUB_OWNER/$GITHUB_REPO/releases/download/latest/version.json?t=${System.currentTimeMillis()}"
                val conn = (URL(urlStr).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 8000
                    readTimeout = 8000
                }
                val jsonText = conn.inputStream.bufferedReader().use { it.readText() }
                conn.disconnect()

                val obj = JSONObject(jsonText)
                val remoteCode = obj.optInt("versionCode", 0)
                val remoteName = obj.optString("versionName", "")
                val apkUrl = obj.optString("apkUrl", "")
                val notes = obj.optString("notes", "New build available")
                val localCode = getCurrentVersionCode()

                if (remoteCode > localCode && apkUrl.isNotBlank()) {
                    val payload = JSONObject().apply {
                        put("hasUpdate", true)
                        put("versionName", remoteName)
                        put("apkUrl", apkUrl)
                        put("notes", notes)
                    }.toString()
                    notifyWeb("UPDATE_AVAILABLE", payload)
                } else if (!silent) {
                    notifyWeb("UPDATE_STATUS", "App is already up to date (v$localCode)")
                }
            } catch (e: Exception) {
                if (!silent) {
                    notifyWeb("UPDATE_STATUS", "Update check failed: ${e.message ?: "network error"}")
                }
            }
        }
    }

    private fun downloadAndInstallApk(apkUrl: String) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !packageManager.canRequestPackageInstalls()) {
            notifyWeb("UPDATE_STATUS", "Allow 'Install unknown apps' & tap Update again")
            runOnUiThread {
                val intent = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES).apply {
                    data = Uri.parse("package:$packageName")
                }
                startActivity(intent)
            }
            return
        }

        ioExecutor.execute {
            try {
                notifyWeb("UPDATE_STATUS", "Downloading update APK...")
                val outDir = File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "updates").apply { mkdirs() }
                val apkFile = File(outDir, "update.apk")

                val conn = (URL(apkUrl).openConnection() as HttpURLConnection).apply {
                    connectTimeout = 10000
                    readTimeout = 20000
                }
                conn.inputStream.use { input ->
                    FileOutputStream(apkFile).use { output ->
                        input.copyTo(output)
                    }
                }
                conn.disconnect()

                val apkUri = FileProvider.getUriForFile(this, "$packageName.fileprovider", apkFile)
                val installIntent = Intent(Intent.ACTION_VIEW).apply {
                    setDataAndType(apkUri, "application/vnd.android.package-archive")
                    addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
                    addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                }
                runOnUiThread { startActivity(installIntent) }
            } catch (e: Exception) {
                notifyWeb("UPDATE_STATUS", "Download failed: ${e.message ?: "error"}")
            }
        }
    }

    private fun requestBluetoothPermissionsImmediately() {
        val needed = mutableListOf<String>()
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            listOf(
                Manifest.permission.BLUETOOTH_CONNECT,
                Manifest.permission.BLUETOOTH_SCAN,
                Manifest.permission.BLUETOOTH_ADVERTISE
            ).forEach {
                if (ContextCompat.checkSelfPermission(this, it) != PackageManager.PERMISSION_GRANTED) {
                    needed.add(it)
                }
            }
        }
        if (needed.isNotEmpty()) {
            permissionLauncher.launch(needed.toTypedArray())
        } else {
            initBluetoothHidIfNeeded()
        }
    }

    @SuppressLint("MissingPermission")
    private fun initBluetoothHidIfNeeded() {
        val adapter = btAdapter ?: return
        if (!adapter.isEnabled) {
            startActivity(Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE))
            return
        }
        if (hidDevice != null && isHidRegistered) {
            syncConnectionStateToWeb()
            return
        }

        adapter.getProfileProxy(this, object : BluetoothProfile.ServiceListener {
            override fun onServiceConnected(profile: Int, proxy: BluetoothProfile) {
                if (profile == BluetoothProfile.HID_DEVICE) {
                    val deviceService = proxy as BluetoothHidDevice
                    hidDevice = deviceService
                    val sdp = BluetoothHidDeviceAppSdpSettings(
                        "3D BT Keyboard & Mouse",
                        "Wireless HID Controller",
                        "SagarDev",
                        BluetoothHidDevice.SUBCLASS1_COMBO,
                        hidDescriptor
                    )
                    deviceService.registerApp(sdp, null, null, hidExecutor, object : BluetoothHidDevice.Callback() {
                        override fun onAppStatusChanged(pluggedDevice: BluetoothDevice?, registered: Boolean) {
                            isHidRegistered = registered
                            if (pluggedDevice != null && registered) {
                                hostDevice = pluggedDevice
                            }
                            if (registered) {
                                notifyWeb("BT_STATUS", "HID Service Active")
                                syncConnectionStateToWeb()
                            } else {
                                notifyWeb("BT_STATUS", "HID Unregistered")
                            }
                        }

                        override fun onConnectionStateChanged(device: BluetoothDevice?, state: Int) {
                            when (state) {
                                BluetoothProfile.STATE_CONNECTED -> {
                                    hostDevice = device
                                    notifyWeb("BT_CONNECTED", device?.name ?: "Connected Device")
                                }
                                BluetoothProfile.STATE_DISCONNECTED -> {
                                    if (hostDevice?.address == device?.address) {
                                        hostDevice = null
                                    }
                                    notifyWeb("BT_DISCONNECTED", "Disconnected")
                                }
                            }
                        }
                    })
                }
            }

            override fun onServiceDisconnected(profile: Int) {
                if (profile == BluetoothProfile.HID_DEVICE) {
                    hidDevice = null
                    isHidRegistered = false
                }
            }
        }, BluetoothProfile.HID_DEVICE)
    }

    private fun notifyWeb(event: String, payload: String) {
        runOnUiThread {
            val encoded = android.util.Base64.encodeToString(payload.toByteArray(Charsets.UTF_8), android.util.Base64.NO_WRAP)
            webView.evaluateJavascript("window.onAndroidEventB64 && window.onAndroidEventB64('$event', '$encoded')", null)
        }
    }

    inner class HidJsBridge {
        @Volatile
        private var currentButtons = 0

        @JavascriptInterface
        fun showSystemKeyboard() {
            runOnUiThread {
                webView.requestFocus()
                val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
                imm.showSoftInput(webView, InputMethodManager.SHOW_FORCED)
            }
        }

        @JavascriptInterface
        fun hideSystemKeyboard() {
            runOnUiThread {
                val imm = getSystemService(Context.INPUT_METHOD_SERVICE) as InputMethodManager
                imm.hideSoftInputFromWindow(webView.windowToken, 0)
            }
        }

        @JavascriptInterface
        fun checkUpdateNow() {
            checkGithubUpdate(silent = false)
        }

        @JavascriptInterface
        fun installUpdate(apkUrl: String) {
            downloadAndInstallApk(apkUrl)
        }

        @JavascriptInterface
        fun makeDiscoverable() {
            runOnUiThread {
                val intent = Intent(BluetoothAdapter.ACTION_REQUEST_DISCOVERABLE).apply {
                    putExtra(BluetoothAdapter.EXTRA_DISCOVERABLE_DURATION, 180)
                }
                startActivity(intent)
            }
        }

        @JavascriptInterface
        fun openSystemBluetoothSettings() {
            runOnUiThread {
                startActivity(Intent(Settings.ACTION_BLUETOOTH_SETTINGS))
            }
        }

        @SuppressLint("MissingPermission")
        @JavascriptInterface
        fun getPairedDevices(): String {
            val arr = JSONArray()
            val connectedAddr = (hostDevice ?: hidDevice?.connectedDevices?.firstOrNull())?.address
            btAdapter?.bondedDevices?.forEach { dev ->
                val obj = JSONObject()
                obj.put("name", dev.name ?: "Unknown Device")
                obj.put("address", dev.address)
                obj.put("connected", connectedAddr == dev.address)
                arr.put(obj)
            }
            return arr.toString()
        }

        @SuppressLint("MissingPermission")
        @JavascriptInterface
        fun connectDevice(address: String) {
            val dev = btAdapter?.getRemoteDevice(address) ?: return
            hidExecutor.execute {
                hidDevice?.connect(dev)
            }
        }

        @SuppressLint("MissingPermission")
        @JavascriptInterface
        fun disconnectDevice() {
            val target = hostDevice ?: hidDevice?.connectedDevices?.firstOrNull() ?: return
            hidExecutor.execute {
                hidDevice?.disconnect(target)
            }
        }

        @SuppressLint("MissingPermission")
        @JavascriptInterface
        fun sendMouse(dx: Int, dy: Int, wheel: Int) {
            val dev = hostDevice ?: hidDevice?.connectedDevices?.firstOrNull() ?: return
            hidExecutor.execute {
                val report = byteArrayOf(
                    currentButtons.toByte(),
                    dx.coerceIn(-127, 127).toByte(),
                    dy.coerceIn(-127, 127).toByte(),
                    wheel.coerceIn(-127, 127).toByte()
                )
                hidDevice?.sendReport(dev, 2, report)
            }
        }

        @SuppressLint("MissingPermission")
        @JavascriptInterface
        fun sendClick(btnMask: Int, isDown: Boolean) {
            val dev = hostDevice ?: hidDevice?.connectedDevices?.firstOrNull() ?: return
            hidExecutor.execute {
                currentButtons = if (isDown) (currentButtons or btnMask) else (currentButtons and btnMask.inv())
                val report = byteArrayOf(currentButtons.toByte(), 0, 0, 0)
                hidDevice?.sendReport(dev, 2, report)
            }
        }

        @SuppressLint("MissingPermission")
        @JavascriptInterface
        fun sendMedia(cmd: String) {
            val dev = hostDevice ?: hidDevice?.connectedDevices?.firstOrNull() ?: return
            hidExecutor.execute {
                val mask: Int = when (cmd) {
                    "PLAY_PAUSE" -> 1 shl 0
                    "NEXT"       -> 1 shl 1
                    "PREV"       -> 1 shl 2
                    "MUTE"       -> 1 shl 3
                    "VOL_UP"     -> 1 shl 4
                    "VOL_DOWN"   -> 1 shl 5
                    "STOP"       -> 1 shl 6
                    "HOME"       -> 1 shl 7
                    else -> 0
                }
                hidDevice?.sendReport(dev, 3, byteArrayOf(mask.toByte()))
                hidDevice?.sendReport(dev, 3, byteArrayOf(0))
            }
        }

        @SuppressLint("MissingPermission")
        @JavascriptInterface
        fun sendKey(modifier: Int, keyCode: Int) {
            val dev = hostDevice ?: hidDevice?.connectedDevices?.firstOrNull() ?: return
            hidExecutor.execute {
                val downReport = byteArrayOf(modifier.toByte(), 0, keyCode.toByte(), 0, 0, 0, 0, 0)
                val upReport = ByteArray(8)
                hidDevice?.sendReport(dev, 1, downReport)
                hidDevice?.sendReport(dev, 1, upReport)
            }
        }
    }
}
