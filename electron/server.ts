import { spawn, type ChildProcess } from "node:child_process";
import { join } from "node:path";

/**
 * How the Electron main process runs the Next.js production server.
 *
 * The app is not a static site: pages render on the server, route handlers read
 * SQLite and the crawl is started through an API call. So the window has one
 * local server behind it, started as `resources/next/server.js` with the same
 * `electron.exe` that shows the window, in its Node role
 * (`ELECTRON_RUN_AS_NODE`). Nothing is installed on the user's machine and no
 * port is opened to the network: the server listens on the loopback interface
 * only.
 */
export interface ServerOptions {
  /** Folder that holds `server.js` and `.next` — the standalone build. */
  appDir: string;
  /** Folder for the database and logs — `%APPDATA%\BobrbyVacancies` or `data/`. */
  dataDir: string;
  /** Chosen by `pickFreePort` in the caller. */
  port: number;
  /** Path of the bundled crawl entry; absent in development. */
  syncEntry?: string;
  /** Extra variables on top of the process environment; never mutated. */
  env?: Partial<NodeJS.ProcessEnv>;
}

export interface ServerHandle {
  port: number;
  child: ChildProcess;
  /** The last lines the server wrote to stderr, for the start-failure dialog. */
  stderrTail: () => string;
}

/** The environment the server and the crawl it starts must see. */
export function serverEnv(options: ServerOptions): NodeJS.ProcessEnv {
  return {
    ...process.env,
    ...(options.env ?? {}),
    ELECTRON_RUN_AS_NODE: "1",
    NODE_ENV: "production",
    PORT: String(options.port),
    HOSTNAME: "127.0.0.1",
    BOBRBY_DATA_DIR: options.dataDir,
    ...(options.syncEntry === undefined ? {} : { BOBRBY_SYNC_ENTRY: options.syncEntry }),
  };
}

/** Starts the standalone server; it is not ready until `waitForServer` says so. */
export function startServer(options: ServerOptions): ServerHandle {
  const child = spawn(process.execPath, [join(options.appDir, "server.js")], {
    cwd: options.appDir,
    env: serverEnv(options),
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });

  // A child that dies during startup writes its reason to stderr; without this
  // tail the dialog would only ever say "the server did not answer".
  let stderr = "";
  child.stderr?.on("data", (chunk: Buffer) => {
    stderr = (stderr + chunk.toString()).slice(-4_000);
  });

  return { port: options.port, child, stderrTail: () => stderr };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Waits until the local server answers. A fixed sleep would be either too
 * short on a slow machine or a visible pause on a fast one, so the readiness
 * signal is the HTTP answer itself. If the process dies early, its output is in
 * the error; a window with "the server did not start" but no reason is useless.
 */
export async function waitForServer(
  port: number,
  timeoutMs = 30_000,
  intervalMs = 200,
  describeChild?: () => string,
): Promise<void> {
  const url = `http://127.0.0.1:${port}/`;
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown = null;

  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2_000) });
      if (response.ok) return;
      lastError = new Error(`HTTP ${response.status}`);
    } catch (error) {
      lastError = error;
    }
    await delay(intervalMs);
  }

  const child = describeChild?.().trim();
  throw new Error(
    `the local server did not answer on 127.0.0.1:${port} in ${timeoutMs} ms ` +
      `(last: ${describeError(lastError)})` +
      (child === undefined || child === "" ? "" : `\n${child}`),
  );
}

/**
 * Stops the server: a polite signal first, a forced one after the grace
 * period. A child that already exited is left alone — killing a dead process
 * is harmless, but waiting for its exit event would hang forever.
 */
export async function stopServer(handle: ServerHandle, graceMs = 5_000): Promise<void> {
  const { child } = handle;
  if (child.exitCode !== null || child.signalCode !== null) return;

  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  child.kill("SIGTERM");
  await Promise.race([exited, delay(graceMs)]);

  if (child.exitCode === null && child.signalCode === null) {
    child.kill("SIGKILL");
    await Promise.race([exited, delay(1_000)]);
  }
}
