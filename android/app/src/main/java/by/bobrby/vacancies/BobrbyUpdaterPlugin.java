package by.bobrby.vacancies;

import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

/**
 * In-app Android updates: stream a release APK into the app's cache folder
 * while hashing it with SHA-256, let the JS updater cancel the download, and
 * hand a verified file to the system package installer through the app's
 * FileProvider. The download runs off the UI thread; every Capacitor reply and
 * progress event is posted back to the main thread.
 */
@CapacitorPlugin(name = "BobrbyUpdater")
public class BobrbyUpdaterPlugin extends Plugin {

    private static final Pattern SAFE_NAME = Pattern.compile("[A-Za-z0-9._-]+\\.apk");
    private static final Pattern SHA256_HEX = Pattern.compile("[0-9a-fA-F]{64}");
    private static final int CONNECT_TIMEOUT_MS = 15_000;
    private static final int READ_TIMEOUT_MS = 60_000;
    private static final long PROGRESS_INTERVAL_MS = 200;

    private final AtomicBoolean cancelled = new AtomicBoolean(false);
    private volatile HttpURLConnection activeConnection = null;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private File updatesDir() throws IOException {
        File dir = new File(getContext().getCacheDir(), "updates");
        if (!dir.exists() && !dir.mkdirs()) {
            throw new IOException("could not create the updates folder");
        }
        return dir.getCanonicalFile();
    }

    /** Only files directly inside the cache folder's `updates` directory are accepted. */
    private File fileInsideUpdates(String path) throws IOException {
        File dir = updatesDir();
        File file = new File(path).getCanonicalFile();
        File parent = file.getParentFile();
        if (parent == null || !parent.getCanonicalPath().equals(dir.getCanonicalPath())) {
            throw new IOException("path is outside the updates folder: " + path);
        }
        return file;
    }

    private JSObject failure(String code, String detail) {
        JSObject result = new JSObject();
        result.put("ok", false);
        result.put("code", code);
        if (detail != null) result.put("detail", detail);
        return result;
    }

    private void resolveOnMain(PluginCall call, JSObject result) {
        mainHandler.post(() -> call.resolve(result));
    }

    private void emitProgress(long received, long total) {
        JSObject data = new JSObject();
        data.put("received", received);
        data.put("total", total);
        mainHandler.post(() -> notifyListeners("progress", data));
    }

    private String sha256Hex(byte[] digest) {
        StringBuilder hex = new StringBuilder(digest.length * 2);
        for (byte value : digest) {
            hex.append(String.format(Locale.US, "%02x", value));
        }
        return hex.toString();
    }

    @PluginMethod
    public void download(PluginCall call) {
        String urlText = call.getString("url");
        String sha256 = call.getString("sha256");
        String name = call.getString("name");
        Long totalValue = call.getLong("totalBytes", 0L);
        long expectedTotal = totalValue == null ? 0L : totalValue;

        if (
            urlText == null ||
            sha256 == null ||
            name == null ||
            !name.endsWith(".apk") ||
            !SAFE_NAME.matcher(name).matches() ||
            !SHA256_HEX.matcher(sha256).matches()
        ) {
            resolveOnMain(call, failure("download", "invalid download request"));
            return;
        }

        cancelled.set(false);
        final String expectedHash = sha256.toLowerCase(Locale.US);
        new Thread(() -> {
            File destination = null;
            FileOutputStream output = null;
            InputStream input = null;
            HttpURLConnection connection = null;
            try {
                File dir = updatesDir();
                File[] existing = dir.listFiles();
                if (existing != null) {
                    for (File old : existing) {
                        if (old.isFile()) old.delete();
                    }
                }
                destination = new File(dir, name);
                URL url = new URL(urlText);
                connection = (HttpURLConnection) url.openConnection();
                connection.setInstanceFollowRedirects(true);
                connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
                connection.setReadTimeout(READ_TIMEOUT_MS);
                connection.setRequestProperty("Accept", "application/octet-stream");
                connection.setRequestProperty("User-Agent", "BobrbyVacancies-Updater");
                activeConnection = connection;

                int status = connection.getResponseCode();
                if (status < 200 || status >= 300) {
                    throw new IOException("the update server answered HTTP " + status);
                }
                long total = expectedTotal;
                long headerLength = connection.getContentLengthLong();
                if (total <= 0 && headerLength > 0) total = headerLength;

                MessageDigest messageDigest = MessageDigest.getInstance("SHA-256");
                input = connection.getInputStream();
                output = new FileOutputStream(destination);
                byte[] buffer = new byte[65536];
                long received = 0;
                long lastProgress = -PROGRESS_INTERVAL_MS;
                int read;
                while ((read = input.read(buffer)) != -1) {
                    if (cancelled.get()) throw new IOException("cancelled");
                    output.write(buffer, 0, read);
                    messageDigest.update(buffer, 0, read);
                    received += read;
                    long nowMs = SystemClock.uptimeMillis();
                    if (
                        nowMs - lastProgress >= PROGRESS_INTERVAL_MS ||
                        (total > 0 && received >= total)
                    ) {
                        lastProgress = nowMs;
                        emitProgress(received, total);
                    }
                }
                output.close();
                output = null;
                input.close();
                input = null;
                if (cancelled.get()) throw new IOException("cancelled");

                String actualHash = sha256Hex(messageDigest.digest());
                if (!actualHash.equals(expectedHash)) {
                    destination.delete();
                    destination = null;
                    resolveOnMain(call, failure("checksum", "downloaded APK digest differs"));
                    return;
                }

                JSObject result = new JSObject();
                result.put("ok", true);
                result.put("path", destination.getAbsolutePath());
                result.put("bytes", received);
                destination = null;
                resolveOnMain(call, result);
            } catch (Exception error) {
                if (destination != null) destination.delete();
                if (cancelled.get()) {
                    resolveOnMain(call, failure("cancelled", null));
                } else {
                    String detail = error.getMessage() == null ? error.toString() : error.getMessage();
                    resolveOnMain(call, failure("download", detail));
                }
            } finally {
                try {
                    if (input != null) input.close();
                } catch (Exception ignored) {
                    // Stream is already closing or closed.
                }
                try {
                    if (output != null) output.close();
                } catch (Exception ignored) {
                    // Stream is already closing or closed.
                }
                if (connection != null) connection.disconnect();
                if (activeConnection == connection) activeConnection = null;
            }
        }, "bobrby-updater-download").start();
    }

    @PluginMethod
    public void cancelDownload(PluginCall call) {
        cancelled.set(true);
        HttpURLConnection connection = activeConnection;
        if (connection != null) connection.disconnect();
        JSObject result = new JSObject();
        result.put("ok", true);
        resolveOnMain(call, result);
    }

    @PluginMethod
    public void install(PluginCall call) {
        String path = call.getString("path");
        if (path == null) {
            resolveOnMain(call, failure("missing", "no update file path"));
            return;
        }
        File file;
        try {
            file = fileInsideUpdates(path);
        } catch (Exception error) {
            resolveOnMain(call, failure("missing", error.getMessage()));
            return;
        }
        if (!file.exists() || !file.isFile() || !file.getName().endsWith(".apk")) {
            resolveOnMain(call, failure("missing", "the update file is missing"));
            return;
        }

        Context context = getContext();
        if (Build.VERSION.SDK_INT >= 26 && !context.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent settings = new Intent(
                    Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + context.getPackageName())
                );
                settings.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(settings);
                resolveOnMain(call, failure("permission", "allow installing unknown apps for this app"));
            } catch (Exception error) {
                String detail = error.getMessage() == null ? error.toString() : error.getMessage();
                resolveOnMain(call, failure("launch", detail));
            }
            return;
        }

        try {
            Uri uri = FileProvider.getUriForFile(context, context.getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(intent);
            JSObject result = new JSObject();
            result.put("ok", true);
            resolveOnMain(call, result);
        } catch (ActivityNotFoundException error) {
            resolveOnMain(call, failure("launch", "no Android installer activity handled the APK"));
        } catch (Exception error) {
            String detail = error.getMessage() == null ? error.toString() : error.getMessage();
            resolveOnMain(call, failure("launch", detail));
        }
    }
}
