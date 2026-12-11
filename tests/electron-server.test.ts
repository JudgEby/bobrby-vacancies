import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { pickFreePort } from "../electron/port";
import { serverEnv, startServer, stopServer, waitForServer } from "../electron/server";

const SERVER_JS = `
const http = require("node:http");
http.createServer((req, res) => { res.statusCode = 200; res.end("ok"); })
  .listen(Number(process.env.PORT), process.env.HOSTNAME, () => console.log("ready"));
`;

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-server-"));
  writeFileSync(join(dir, "server.js"), SERVER_JS);
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe("serverEnv", () => {
  it("passes the port, the host and the data folder to the server", () => {
    const env = serverEnv({
      appDir: "/app",
      dataDir: "/data",
      port: 3456,
      syncEntry: "/app/sync.cjs",
    });

    expect(env.PORT).toBe("3456");
    expect(env.HOSTNAME).toBe("127.0.0.1");
    expect(env.BOBRBY_DATA_DIR).toBe("/data");
    expect(env.BOBRBY_SYNC_ENTRY).toBe("/app/sync.cjs");
    expect(env.ELECTRON_RUN_AS_NODE).toBe("1");
  });

  it("leaves BOBRBY_SYNC_ENTRY out when there is no bundle", () => {
    const env = serverEnv({ appDir: "/app", dataDir: "/data", port: 1 });

    expect(env.BOBRBY_SYNC_ENTRY).toBeUndefined();
  });

  it("keeps the caller's environment untouched", () => {
    const given = { PATH: "x" };

    serverEnv({ appDir: "/app", dataDir: "/data", port: 1, env: given });

    expect(given).toEqual({ PATH: "x" });
  });
});

describe("startServer", () => {
  it("starts a server, waits for it and stops it", async () => {
    const port = await pickFreePort();
    const handle = startServer({ appDir: dir, dataDir: dir, port });

    await expect(waitForServer(port, 5_000, 50)).resolves.toBeUndefined();
    const response = await fetch(`http://127.0.0.1:${port}/`);
    expect(await response.text()).toBe("ok");

    await stopServer(handle, 2_000);
    expect(handle.child.exitCode !== null || handle.child.killed).toBe(true);
  });

  it("includes the server's own output in the failure", async () => {
    writeFileSync(
      join(dir, "server.js"),
      'console.error("boom: cannot find the database"); process.exit(1);\n',
    );
    const port = await pickFreePort();
    const handle = startServer({ appDir: dir, dataDir: dir, port });

    await expect(waitForServer(port, 2_000, 50, handle.stderrTail)).rejects.toThrow(/boom/);
  });

  it("rejects when nothing answers in time", async () => {
    const port = await pickFreePort();

    await expect(waitForServer(port, 300, 50)).rejects.toThrow(/did not answer/);
  });
});
