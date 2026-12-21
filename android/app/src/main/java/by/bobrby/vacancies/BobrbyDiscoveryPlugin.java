package by.bobrby.vacancies;

import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.net.DatagramPacket;
import java.net.DatagramSocket;
import java.net.InetAddress;
import java.net.InterfaceAddress;
import java.net.NetworkInterface;
import java.net.SocketTimeoutException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import org.json.JSONObject;

/**
 * Finds the desktop receiver on the home Wi-Fi: broadcasts the sync ping on
 * UDP port 47812, collects the pong answers that carry the HTTP port, device
 * name and protocol version, and always closes the socket.
 */
@CapacitorPlugin(name = "BobrbyDiscovery")
public class BobrbyDiscoveryPlugin extends Plugin {

    private static final int DISCOVERY_PORT = 47812;
    private static final String PING = "bobrby-sync:ping";
    private static final String PONG_PREFIX = "bobrby-sync:pong:";
    private static final int DEFAULT_TIMEOUT_MS = 2000;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private List<InetAddress> broadcastTargets() throws Exception {
        List<InetAddress> targets = new ArrayList<>();
        targets.add(InetAddress.getByName("255.255.255.255"));
        Enumeration<NetworkInterface> interfaces = NetworkInterface.getNetworkInterfaces();
        while (interfaces != null && interfaces.hasMoreElements()) {
            NetworkInterface network = interfaces.nextElement();
            if (!network.isUp() || network.isLoopback()) continue;
            for (InterfaceAddress entry : network.getInterfaceAddresses()) {
                InetAddress broadcast = entry.getBroadcast();
                if (broadcast != null) targets.add(broadcast);
            }
        }
        return targets;
    }

    private void sendPing(DatagramSocket socket, byte[] payload, List<InetAddress> targets) {
        for (InetAddress target : targets) {
            try {
                socket.send(new DatagramPacket(payload, payload.length, target, DISCOVERY_PORT));
            } catch (Exception ignored) {
                // One interface may refuse broadcast; the others still get the ping.
            }
        }
    }

    @PluginMethod
    public void discover(final PluginCall call) {
        final int timeoutMs = call.getInt("timeoutMs", DEFAULT_TIMEOUT_MS);
        new Thread(() -> {
            List<JSONObject> found = new ArrayList<>();
            Set<String> seen = new HashSet<>();
            DatagramSocket socket = null;
            try {
                socket = new DatagramSocket();
                socket.setBroadcast(true);
                socket.setSoTimeout(400);
                byte[] payload = PING.getBytes(StandardCharsets.UTF_8);
                List<InetAddress> targets = broadcastTargets();
                long deadline = System.currentTimeMillis() + timeoutMs;
                long nextPing = 0;
                byte[] buffer = new byte[2048];
                while (System.currentTimeMillis() < deadline) {
                    if (System.currentTimeMillis() >= nextPing) {
                        sendPing(socket, payload, targets);
                        nextPing = System.currentTimeMillis() + 600;
                    }
                    try {
                        DatagramPacket packet = new DatagramPacket(buffer, buffer.length);
                        socket.receive(packet);
                        String text = new String(packet.getData(), 0, packet.getLength(), StandardCharsets.UTF_8);
                        if (!text.startsWith(PONG_PREFIX)) continue;
                        JSONObject info = new JSONObject(text.substring(PONG_PREFIX.length()));
                        String address = packet.getAddress().getHostAddress();
                        String key = address + ":" + info.getInt("port");
                        if (!seen.add(key)) continue;
                        info.put("address", address);
                        found.add(info);
                    } catch (SocketTimeoutException ignored) {
                        // Keep waiting until the deadline.
                    }
                }
                JSArray computers = new JSArray();
                for (JSONObject item : found) computers.put(item);
                JSObject result = new JSObject();
                result.put("computers", computers);
                mainHandler.post(() -> call.resolve(result));
            } catch (Exception error) {
                mainHandler.post(() -> call.reject("Не удалось найти компьютеры в сети", error));
            } finally {
                if (socket != null) socket.close();
            }
        }).start();
    }
}
