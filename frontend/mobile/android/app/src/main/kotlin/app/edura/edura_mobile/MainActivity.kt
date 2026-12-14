package app.edura.edura_mobile

import android.content.ActivityNotFoundException
import android.content.Intent
import android.net.Uri
import io.flutter.embedding.android.FlutterActivity
import io.flutter.embedding.engine.FlutterEngine
import io.flutter.plugin.common.MethodChannel

class MainActivity : FlutterActivity() {
    // os-s5: "app.edura/links" opens a tel: link in the dialer and an https link (WhatsApp's wa.me)
    // in the phone's chosen app. Nothing else is opened. Answers true when an app took it.
    override fun configureFlutterEngine(flutterEngine: FlutterEngine) {
        super.configureFlutterEngine(flutterEngine)
        MethodChannel(flutterEngine.dartExecutor.binaryMessenger, "app.edura/links")
            .setMethodCallHandler { call, result ->
                val uri = (call.arguments as? String)?.let { Uri.parse(it) }
                if (call.method != "open" || uri == null || uri.scheme !in listOf("tel", "https")) {
                    result.success(false)
                    return@setMethodCallHandler
                }
                val action = if (uri.scheme == "tel") Intent.ACTION_DIAL else Intent.ACTION_VIEW
                try {
                    startActivity(Intent(action, uri))
                    result.success(true)
                } catch (e: ActivityNotFoundException) {
                    result.success(false)
                }
            }
    }
}
