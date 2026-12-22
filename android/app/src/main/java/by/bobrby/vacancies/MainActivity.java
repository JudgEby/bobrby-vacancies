package by.bobrby.vacancies;

import android.os.Bundle;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(BobrbyStoragePlugin.class);
        registerPlugin(BobrbyUpdaterPlugin.class);
        registerPlugin(BobrbyDiscoveryPlugin.class);
        registerPlugin(BobrbyActionsPlugin.class);
        super.onCreate(savedInstanceState);
    }
}
