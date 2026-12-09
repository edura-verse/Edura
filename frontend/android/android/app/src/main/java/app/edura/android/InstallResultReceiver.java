package app.edura.android;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;
import android.util.Log;

/** Android's answer to an install request. Not exported: only our own PendingIntent reaches it. */
public final class InstallResultReceiver extends BroadcastReceiver {
    @Override
    @SuppressWarnings("deprecation")
    public void onReceive(Context context, Intent intent) {
        int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE);
        if (status == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            // Android wants a tap after all: stop trying silently; the "Update ready" dialog takes over.
            context.getSharedPreferences("updates", Context.MODE_PRIVATE).edit().putBoolean("needsTap", true).apply();
            Intent confirm = intent.getParcelableExtra(Intent.EXTRA_INTENT);
            if (confirm == null) return;
            confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            try {
                context.startActivity(confirm);
            } catch (RuntimeException e) {
                // From the background Android may refuse; the dialog at the next open covers it.
            }
        } else if (status != PackageInstaller.STATUS_SUCCESS) {
            Log.w("EduraUpdate", "install failed: " + intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE));
        }
    }
}
