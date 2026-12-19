package by.bobrby.vacancies;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.StandardCopyOption;

/**
 * File operations for the migration backup rule inside the app's private
 * storage. The database lives in the SQLite plugin's databases folder, which
 * the stock Filesystem plugin cannot reach, so this tiny plugin resolves the
 * database path, creates the backups folder and copies a backup back over the
 * live database. Every path must stay inside the app's data directory.
 */
@CapacitorPlugin(name = "BobrbyStorage")
public class BobrbyStoragePlugin extends Plugin {

    private void requireInsideDataDir(String path) throws IOException {
        if (path == null || path.isEmpty()) {
            throw new IOException("path is required");
        }
        File dataDir = new File(getContext().getApplicationInfo().dataDir).getCanonicalFile();
        File target = new File(path).getCanonicalFile();
        String prefix = dataDir.getPath() + File.separator;
        if (!target.getPath().startsWith(prefix)) {
            throw new IOException("path is outside the app storage: " + path);
        }
    }

    @PluginMethod
    public void databasePath(PluginCall call) {
        String name = call.getString("name", "bobrby");
        File file = getContext().getDatabasePath(name + "SQLite.db");
        JSObject result = new JSObject();
        result.put("path", file.getAbsolutePath());
        call.resolve(result);
    }

    @PluginMethod
    public void ensureDir(PluginCall call) {
        String path = call.getString("path");
        try {
            requireInsideDataDir(path);
            File dir = new File(path);
            if (!dir.exists() && !dir.mkdirs()) {
                throw new IOException("could not create folder: " + path);
            }
            JSObject result = new JSObject();
            result.put("path", dir.getAbsolutePath());
            call.resolve(result);
        } catch (Exception error) {
            call.reject(error.getMessage());
        }
    }

    @PluginMethod
    public void exists(PluginCall call) {
        String path = call.getString("path");
        try {
            requireInsideDataDir(path);
            JSObject result = new JSObject();
            result.put("exists", new File(path).exists());
            call.resolve(result);
        } catch (Exception error) {
            call.reject(error.getMessage());
        }
    }

    @PluginMethod
    public void restore(PluginCall call) {
        String from = call.getString("from");
        String to = call.getString("to");
        try {
            requireInsideDataDir(from);
            requireInsideDataDir(to);
            new File(to + "-wal").delete();
            new File(to + "-shm").delete();
            Files.copy(
                new File(from).toPath(),
                new File(to).toPath(),
                StandardCopyOption.REPLACE_EXISTING
            );
            call.resolve();
        } catch (Exception error) {
            call.reject(error.getMessage());
        }
    }
}
