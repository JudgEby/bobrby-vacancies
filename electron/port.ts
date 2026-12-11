import { createServer } from "node:net";

/**
 * A TCP port that was free a moment ago, chosen by the operating system.
 *
 * The desktop app cannot use a fixed port: another copy of the program, a dev
 * server or an unrelated program may already hold it, and `next start` would
 * then fail before the window opens. Binding to port 0 asks the OS for any
 * free port; the probe is closed immediately and the answer is passed to the
 * server through `PORT`. A tiny race remains — another process may take the
 * port between the probe and the server — and the caller handles it by showing
 * the start error with a retry button.
 */
export function pickFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    probe.unref();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = address !== null && typeof address === "object" ? address.port : 0;
      probe.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error("the operating system returned no port"));
      });
    });
  });
}
