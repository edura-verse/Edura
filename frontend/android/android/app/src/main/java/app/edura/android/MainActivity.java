package app.edura.android;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(EduraShell.class); // before super: it prepares the WebView before the first page loads
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
    }
}
