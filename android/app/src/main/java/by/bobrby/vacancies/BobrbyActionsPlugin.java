package by.bobrby.vacancies;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * System actions for the Android app. `dial` opens the dialer with the number
 * already typed in (ACTION_DIAL — the owner places the call in the dialer, so
 * no call permission is asked). `share` opens Android's share chooser for a
 * plain-text vacancy description. Both start the activity on the main thread
 * and resolve with a small status instead of throwing at the page.
 */
@CapacitorPlugin(name = "BobrbyActions")
public class BobrbyActionsPlugin extends Plugin {

    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private JSObject failure(String code) {
        JSObject result = new JSObject();
        result.put("ok", false);
        result.put("code", code);
        return result;
    }

    private JSObject success() {
        JSObject result = new JSObject();
        result.put("ok", true);
        return result;
    }

    @PluginMethod
    public void dial(final PluginCall call) {
        final String number = call.getString("number");
        if (number == null || number.isEmpty()) {
            mainHandler.post(() -> call.resolve(failure("no-number")));
            return;
        }
        mainHandler.post(() -> {
            try {
                Intent intent = new Intent(Intent.ACTION_DIAL, Uri.fromParts("tel", number, null));
                getActivity().startActivity(intent);
                call.resolve(success());
            } catch (ActivityNotFoundException error) {
                call.resolve(failure("no-dialer"));
            } catch (Exception error) {
                call.resolve(failure("no-dialer"));
            }
        });
    }

    @PluginMethod
    public void share(final PluginCall call) {
        final String text = call.getString("text");
        final String subject = call.getString("subject", "");
        if (text == null || text.isEmpty()) {
            mainHandler.post(() -> call.resolve(failure("no-text")));
            return;
        }
        mainHandler.post(() -> {
            try {
                Intent send = new Intent(Intent.ACTION_SEND);
                send.setType("text/plain");
                send.putExtra(Intent.EXTRA_SUBJECT, subject == null ? "" : subject);
                send.putExtra(Intent.EXTRA_TEXT, text);
                getActivity().startActivity(Intent.createChooser(send, null));
                call.resolve(success());
            } catch (ActivityNotFoundException error) {
                call.resolve(failure("no-share"));
            } catch (Exception error) {
                call.resolve(failure("no-share"));
            }
        });
    }
}
