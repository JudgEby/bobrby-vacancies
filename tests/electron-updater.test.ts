import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { UpdateCancelledError } from "../electron/update-download";
import { STAGING_PREFIX } from "../electron/update-stage";
import {
  cleanupUpdateFiles,
  createUpdater,
  type Updater,
  type UpdaterDeps,
} from "../electron/updater";
import { RELEASES_URL } from "../lib/update-release";
import type { UpdateState } from "../lib/update-types";

const SETUP_BYTES = Buffer.from("installer bytes for 1.2.0");
const ZIP_BYTES = Buffer.from("portable zip bytes for 1.2.0");
const SETUP_SHA = createHash("sha256").update(SETUP_BYTES).digest("hex");
const ZIP_SHA = createHash("sha256").update(ZIP_BYTES).digest("hex");

interface Route {
  release?: unknown;
  releaseError?: Error;
  releaseStatus?: number;
  setup?: Buffer;
  zip?: Buffer;
  setupStream?: () => ReadableStream<Uint8Array>;
}

function releasePayload(
  version: string,
  options: { setupDigest?: string; zipDigest?: string } = {},
): Record<string, unknown>[] {
  return [
    {
      tag_name: `v${version}`,
      body: "Что нового:\n- исправления",
      assets: [
        {
          name: `Bobrby-Vacancies-Setup-${version}.exe`,
          browser_download_url: `https://dl.test/Setup-${version}.exe`,
          size: SETUP_BYTES.length,
          digest: `sha256:${options.setupDigest ?? SETUP_SHA}`,
        },
        {
          name: `Bobrby-Vacancies-${version}-win-x64.zip`,
          browser_download_url: `https://dl.test/portable-${version}.zip`,
          size: ZIP_BYTES.length,
          digest: `sha256:${options.zipDigest ?? ZIP_SHA}`,
        },
      ],
    },
  ];
}

function fakeFetch(route: Route) {
  const calls: { url: string; init?: RequestInit }[] = [];
  const impl = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    calls.push({ url, init });
    if (url === RELEASES_URL) {
      if (route.releaseError !== undefined) throw route.releaseError;
      if (route.releaseStatus !== undefined && route.releaseStatus !== 200) {
        return new Response("nope", { status: route.releaseStatus });
      }
      return new Response(JSON.stringify(route.release), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    }
    if (url.startsWith("https://dl.test/Setup-")) {
      if (route.setupStream !== undefined) {
        return new Response(route.setupStream(), { status: 200 });
      }
      return new Response(new Uint8Array(route.setup ?? SETUP_BYTES), { status: 200 });
    }
    if (url.startsWith("https://dl.test/portable-")) {
      return new Response(new Uint8Array(route.zip ?? ZIP_BYTES), { status: 200 });
    }
    return new Response("missing", { status: 404 });
  };
  return { impl: impl as typeof fetch, calls };
}

function portableExtract(version: string): (zip: string, destination: string) => Promise<void> {
  return async (_zip, destination) => {
    mkdirSync(join(destination, "resources", "app"), { recursive: true });
    writeFileSync(join(destination, "Bobrby Vacancies.exe"), "exe");
    writeFileSync(join(destination, "portable.marker"), "");
    writeFileSync(
      join(destination, "resources", "app", "package.json"),
      JSON.stringify({ name: "bobrby-vacancies", version }),
    );
  };
}

let dir: string;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "bobrby-updater-"));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

interface Harness {
  updater: Updater;
  states: UpdateState[];
  launched: string[][];
  launchedLogs: string[];
  calls: { url: string; init?: RequestInit }[];
  counters: { quits: number; crawlChecks: number };
  tempRoot: string;
  exePath: string;
  route: Route;
  deps: UpdaterDeps;
}

function makeHarness(options: {
  route?: Route;
  flavor?: "installed" | "portable";
  crawlRunning?: () => boolean | Promise<boolean>;
  launchHelper?: (args: string[], logPath: string) => Promise<void>;
  extractZip?: (zip: string, destination: string, signal?: AbortSignal) => Promise<void>;
  onChange?: (state: UpdateState) => void;
  quit?: () => void | Promise<void>;
  watchdogMs?: number;
} = {}): Harness {
  const route = options.route ?? { release: releasePayload("1.2.0") };
  const { impl, calls } = fakeFetch(route);
  const states: UpdateState[] = [];
  const launched: string[][] = [];
  const launchedLogs: string[] = [];
  const counters = { quits: 0, crawlChecks: 0 };
  const flavor = options.flavor ?? "installed";
  const exePath = join(dir, "Progs", "Bobrby Vacancies", "Bobrby Vacancies.exe");
  const deps: UpdaterDeps = {
    currentVersion: "1.0.0",
    flavor,
    tempRoot: join(dir, "tmp"),
    exePath,
    quit:
      options.quit ??
      (() => {
        counters.quits += 1;
      }),
    watchdogMs: options.watchdogMs,
    crawlRunning: async () => {
      counters.crawlChecks += 1;
      return options.crawlRunning === undefined ? false : options.crawlRunning();
    },
    onChange: (state) => {
      states.push(state);
      options.onChange?.(state);
    },
    fetchImpl: impl,
    makeId: () => "attempt",
    now: () => new Date("2026-12-18T10:00:00.000Z"),
    extractZip: options.extractZip ?? portableExtract("1.2.0"),
    launchHelper: async (args, logPath) => {
      launched.push(args);
      launchedLogs.push(logPath);
      if (options.launchHelper !== undefined) await options.launchHelper(args, logPath);
    },
  };
  return {
    updater: createUpdater(deps),
    states,
    launched,
    launchedLogs,
    calls,
    counters,
    tempRoot: deps.tempRoot,
    exePath,
    route,
    deps,
  };
}

function phaseNames(states: UpdateState[]): string[] {
  return states.map((state) => state.phase);
}

describe("createUpdater", () => {
  it("starts idle with the running version", () => {
    const h = makeHarness();
    expect(h.updater.getState()).toEqual({
      phase: "idle",
      currentVersion: "1.0.0",
      latestVersion: null,
      notes: "",
      receivedBytes: 0,
      totalBytes: 0,
      error: null,
      dismissed: false,
    });
  });

  it("checks GitHub and offers a newer release with its notes and size", async () => {
    const h = makeHarness();
    const state = await h.updater.check();
    expect(state).toMatchObject({
      phase: "available",
      latestVersion: "1.2.0",
      notes: "Что нового:\n- исправления",
      totalBytes: SETUP_BYTES.length,
      error: null,
      dismissed: false,
    });
    expect(phaseNames(h.states)).toEqual(["checking", "available"]);
    expect(h.calls[0].url).toBe(RELEASES_URL);
    const headers = h.calls[0].init?.headers as Record<string, string>;
    expect(headers.Accept).toBe("application/vnd.github+json");
  });

  it("reports up to date when the release is not newer", async () => {
    const h = makeHarness({ route: { release: releasePayload("1.0.0") } });
    const state = await h.updater.check();
    expect(state).toMatchObject({ phase: "upToDate", latestVersion: null, error: null });
    expect(phaseNames(h.states)).toEqual(["checking", "upToDate"]);
  });

  it("keeps a startup check silent when the network fails", async () => {
    const h = makeHarness({ route: { releaseError: new TypeError("fetch failed") } });
    const state = await h.updater.check({ silent: true });
    expect(state.phase).toBe("idle");
    expect(state.error).toBeNull();
    expect(h.states.every((entry) => entry.error === null)).toBe(true);
  });

  it("shows a network failure when the user asked to check", async () => {
    const h = makeHarness({ route: { releaseError: new TypeError("fetch failed") } });
    const state = await h.updater.check();
    expect(state.phase).toBe("error");
    expect(state.error).toMatchObject({ code: "network", retry: "check" });
    expect(state.error?.detail).toContain("fetch failed");
  });

  it("reports a release without a verified asset instead of calling it up to date", async () => {
    const h = makeHarness({
      route: { release: releasePayload("1.2.0", { setupDigest: "not-a-digest" }) },
    });
    const state = await h.updater.check();
    expect(state.phase).toBe("error");
    expect(state.error).toMatchObject({ code: "no-asset", retry: "check" });
    expect(state.error?.detail).toContain("digest");
  });

  it("downloads the installer, starts the helper and asks the app to quit", async () => {
    const h = makeHarness();
    await h.updater.check();
    const state = await h.updater.downloadAndInstall();

    expect(state.phase).toBe("installing");
    expect(h.counters.quits).toBe(1);
    expect(h.launched).toHaveLength(1);
    const args = h.launched[0];
    expect(args).toEqual(expect.arrayContaining(["-Mode", "installed", "-ExePath", h.exePath, "-WatchSeconds", "10"]));
    const installerIndex = args.indexOf("-Installer");
    const installerPath = args[installerIndex + 1];
    expect(installerPath).toMatch(/Bobrby-Vacancies-Setup-1\.2\.0\.exe$/);
    expect(readFileSync(installerPath)).toEqual(SETUP_BYTES);
    expect(existsSync(join(dirname(installerPath), "apply.ps1"))).toBe(true);
    const phases = phaseNames(h.states).filter((phase, index, all) => index === 0 || phase !== all[index - 1]);
    expect(phases).toEqual(["checking", "available", "downloading", "installing"]);
    expect(h.counters.crawlChecks).toBe(2);
  });

  it("refuses to start while a crawl is running and downloads nothing", async () => {
    const h = makeHarness({ crawlRunning: () => true });
    await h.updater.check();
    const state = await h.updater.downloadAndInstall();
    expect(state.phase).toBe("error");
    expect(state.error).toMatchObject({ code: "crawl-running", retry: "install" });
    expect(h.calls).toHaveLength(1);
    expect(h.launched).toHaveLength(0);
    expect(h.counters.quits).toBe(0);
    expect(existsSync(h.tempRoot)).toBe(false);
  });

  it("stops before quitting if a crawl started during the download, then retries", async () => {
    let checks = 0;
    const h = makeHarness({
      crawlRunning: () => {
        checks += 1;
        return checks >= 2;
      },
    });
    await h.updater.check();
    const blocked = await h.updater.downloadAndInstall();
    expect(blocked.phase).toBe("error");
    expect(blocked.error).toMatchObject({ code: "crawl-running", retry: "install" });
    expect(h.counters.quits).toBe(0);
    expect(h.launched).toHaveLength(0);
    expect(existsSync(h.tempRoot)).toBe(false);

    // Once the crawl is over the offer is still known and the update retries.
    checks = -100;
    const retried = await h.updater.downloadAndInstall();
    expect(retried.phase).toBe("installing");
    expect(h.counters.quits).toBe(1);
    expect(h.launched).toHaveLength(1);
  });

  it("rejects a file whose SHA-256 differs, cleans up and can be retried", async () => {
    const h = makeHarness();
    await h.updater.check();
    h.route.setup = Buffer.from("tampered download");
    const failed = await h.updater.downloadAndInstall();
    expect(failed.phase).toBe("error");
    expect(failed.error).toMatchObject({ code: "checksum", retry: "install" });
    expect(h.counters.quits).toBe(0);
    expect(h.launched).toHaveLength(0);
    expect(existsSync(h.tempRoot)).toBe(false);

    h.route.setup = SETUP_BYTES;
    const retried = await h.updater.downloadAndInstall();
    expect(retried.phase).toBe("installing");
    expect(h.counters.quits).toBe(1);
  });

  it("cancels a download, removes the partial file and returns to available", async () => {
    let resolveFirstProgress!: () => void;
    const firstProgress = new Promise<void>((resolve) => {
      resolveFirstProgress = resolve;
    });
    const slowStream = (): ReadableStream<Uint8Array> => {
      let pulls = 0;
      return new ReadableStream({
        pull(controller) {
          pulls += 1;
          if (pulls === 1) {
            controller.enqueue(new Uint8Array(Buffer.from("first chunk")));
          } else if (pulls === 2) {
            setTimeout(() => {
              try {
                controller.enqueue(new Uint8Array(Buffer.from("second chunk")));
                controller.close();
              } catch {
                // The reader may already be cancelled.
              }
            }, 30);
          }
        },
      });
    };
    let seenBytes = false;
    const h = makeHarness({
      route: { release: releasePayload("1.2.0"), setupStream: slowStream },
      onChange: (state) => {
        if (state.phase === "downloading" && state.receivedBytes > 0 && !seenBytes) {
          seenBytes = true;
          resolveFirstProgress();
        }
      },
    });
    await h.updater.check();
    const pending = h.updater.downloadAndInstall();
    await firstProgress;
    h.updater.cancel();
    const state = await pending;
    expect(state.phase).toBe("available");
    expect(state.latestVersion).toBe("1.2.0");
    expect(state.receivedBytes).toBe(0);
    expect(state.error).toBeNull();
    expect(h.counters.quits).toBe(0);
    expect(h.launched).toHaveLength(0);
    expect(existsSync(h.tempRoot)).toBe(false);
  });

  it("cancels preparing the portable update and returns to available", async () => {
    let reachedPreparing!: () => void;
    const preparing = new Promise<void>((resolve) => {
      reachedPreparing = resolve;
    });
    const h = makeHarness({
      flavor: "portable",
      extractZip: async (_zip, _destination, signal) => {
        if (signal?.aborted) throw new UpdateCancelledError();
        await new Promise<void>((resolve) => {
          signal?.addEventListener("abort", () => resolve(), { once: true });
        });
        throw new UpdateCancelledError();
      },
      onChange: (state) => {
        if (state.phase === "preparing") reachedPreparing();
      },
    });
    await h.updater.check();
    const pending = h.updater.downloadAndInstall();
    await preparing;
    expect(h.updater.getState().phase).toBe("preparing");
    h.updater.cancel();
    const state = await pending;
    expect(state.phase).toBe("available");
    expect(state.latestVersion).toBe("1.2.0");
    expect(state.error).toBeNull();
    expect(h.counters.quits).toBe(0);
    expect(h.launched).toHaveLength(0);
    expect(existsSync(h.tempRoot)).toBe(false);
    const progs = join(dir, "Progs");
    expect(
      existsSync(progs) ? readdirSync(progs).filter((name) => name.startsWith(STAGING_PREFIX)) : [],
    ).toEqual([]);
  });

  it("turns an app that stays open after the helper started into a closable error", async () => {
    let finishQuit!: () => void;
    let resolveError!: (state: UpdateState) => void;
    const errorSeen = new Promise<UpdateState>((resolve) => {
      resolveError = resolve;
    });
    const h = makeHarness({
      watchdogMs: 30,
      quit: () =>
        new Promise<void>((resolve) => {
          finishQuit = resolve;
        }),
      onChange: (state) => {
        if (state.phase === "error") resolveError(state);
      },
    });
    await h.updater.check();
    const pending = h.updater.downloadAndInstall();
    const errored = await errorSeen;
    expect(errored.phase).toBe("error");
    expect(errored.error).toMatchObject({ code: "launch", retry: "install" });
    expect(h.launched).toHaveLength(1);
    finishQuit();
    const settled = await pending;
    expect(settled.phase).toBe("error");
  });

  it("ignores a manual check while a download is running", async () => {
    let resolveFirstProgress!: () => void;
    const firstProgress = new Promise<void>((resolve) => {
      resolveFirstProgress = resolve;
    });
    let seen = false;
    const slowStream = (): ReadableStream<Uint8Array> => {
      let pulls = 0;
      return new ReadableStream({
        pull(controller) {
          pulls += 1;
          if (pulls === 1) controller.enqueue(new Uint8Array(Buffer.from("first")));
          else if (pulls === 2) {
            setTimeout(() => {
              try {
                controller.enqueue(new Uint8Array(Buffer.from("second")));
                controller.close();
              } catch {
                // Ignore a cancelled stream.
              }
            }, 20);
          }
        },
      });
    };
    const h = makeHarness({
      route: { release: releasePayload("1.2.0"), setupStream: slowStream },
      onChange: (state) => {
        if (state.phase === "downloading" && state.receivedBytes > 0 && !seen) {
          seen = true;
          resolveFirstProgress();
        }
      },
    });
    await h.updater.check();
    const pending = h.updater.downloadAndInstall();
    await firstProgress;
    const during = await h.updater.check();
    expect(during.phase).toBe("downloading");
    expect(h.calls.filter((call) => call.url === RELEASES_URL)).toHaveLength(1);
    h.updater.cancel();
    const final = await pending;
    expect(final.phase).toBe("available");
  });

  it("stages and validates a portable update, then hands the swap to the helper", async () => {
    const h = makeHarness({
      flavor: "portable",
      extractZip: portableExtract("1.2.0"),
      route: { release: releasePayload("1.2.0") },
    });
    await h.updater.check();
    const state = await h.updater.downloadAndInstall();
    expect(state.phase).toBe("installing");
    expect(h.counters.quits).toBe(1);
    const args = h.launched[0];
    expect(args).toEqual(
      expect.arrayContaining([
        "-Mode",
        "portable",
        "-ExePath",
        h.exePath,
        "-AppDir",
        dirname(h.exePath),
        "-WatchSeconds",
        "10",
      ]),
    );
    expect(h.launchedLogs[0]).toBe(args[args.indexOf("-LogPath") + 1]);
    const staging = args[args.indexOf("-StagingDir") + 1];
    expect(staging.startsWith(join(dirname(dirname(h.exePath)), STAGING_PREFIX))).toBe(true);
    expect(readFileSync(join(staging, "resources", "app", "package.json"), "utf8")).toContain(
      "1.2.0",
    );
    // The zip itself is gone, the extracted tree stays for the helper to move.
    const attemptDir = join(h.tempRoot, "attempt");
    expect(readdirSync(attemptDir).some((name) => name.endsWith(".zip"))).toBe(false);
  });

  it("rejects a portable archive of the wrong version and cleans everything up", async () => {
    const h = makeHarness({
      flavor: "portable",
      extractZip: portableExtract("1.0.0"),
      route: { release: releasePayload("1.2.0") },
    });
    await h.updater.check();
    const state = await h.updater.downloadAndInstall();
    expect(state.phase).toBe("error");
    expect(state.error).toMatchObject({ code: "extract", retry: "install" });
    expect(h.counters.quits).toBe(0);
    expect(h.launched).toHaveLength(0);
    expect(existsSync(h.tempRoot)).toBe(false);
    const progs = join(dir, "Progs");
    expect(readdirSync(progs).filter((name) => name.startsWith(STAGING_PREFIX))).toEqual([]);
  });

  it("reports a helper that could not start and cleans temp files", async () => {
    const h = makeHarness({
      launchHelper: async () => {
        throw new Error("powershell.exe is not available");
      },
    });
    await h.updater.check();
    const state = await h.updater.downloadAndInstall();
    expect(state.phase).toBe("error");
    expect(state.error).toMatchObject({ code: "launch", retry: "install" });
    expect(state.error?.detail).toContain("powershell.exe");
    expect(h.counters.quits).toBe(0);
    expect(existsSync(h.tempRoot)).toBe(false);
  });

  it("remembers a dismissed offer for the same version and resets it for a newer one", async () => {
    const route: Route = { release: releasePayload("1.2.0") };
    const h = makeHarness({ route });
    await h.updater.check();
    expect(h.updater.dismiss()).toMatchObject({ dismissed: true });
    expect(await h.updater.check()).toMatchObject({ dismissed: true, latestVersion: "1.2.0" });

    route.release = [
      {
        tag_name: "v1.3.0",
        body: "Ещё новее",
        assets: [
          {
            name: "Bobrby-Vacancies-Setup-1.3.0.exe",
            browser_download_url: "https://dl.test/Setup-1.3.0.exe",
            size: SETUP_BYTES.length,
            digest: `sha256:${SETUP_SHA}`,
          },
        ],
      },
    ];
    expect(await h.updater.check()).toMatchObject({
      dismissed: false,
      latestVersion: "1.3.0",
      notes: "Ещё новее",
    });
  });
});

describe("cleanupUpdateFiles", () => {
  it("removes the temp folder's entries and stale portable staging and backup folders only", () => {
    const tempRoot = join(dir, "tmp");
    mkdirSync(join(tempRoot, "attempt"), { recursive: true });
    writeFileSync(join(tempRoot, "attempt", "partial.exe"), "x");
    const progs = join(dir, "Progs");
    const app = join(progs, "Bobrby Vacancies");
    const stale = join(progs, `${STAGING_PREFIX}old`);
    const staleBackup = join(progs, "Bobrby Vacancies.old-20261218-100000");
    const other = join(progs, "My Notes");
    mkdirSync(app, { recursive: true });
    mkdirSync(stale, { recursive: true });
    mkdirSync(staleBackup, { recursive: true });
    mkdirSync(other, { recursive: true });
    writeFileSync(join(stale, "Bobrby Vacancies.exe"), "x");
    writeFileSync(join(staleBackup, "Bobrby Vacancies.exe"), "x");
    writeFileSync(join(other, "keep.txt"), "keep");

    cleanupUpdateFiles(tempRoot, app);

    expect(existsSync(tempRoot)).toBe(false);
    expect(existsSync(stale)).toBe(false);
    expect(existsSync(staleBackup)).toBe(false);
    expect(existsSync(app)).toBe(true);
    expect(existsSync(join(other, "keep.txt"))).toBe(true);
  });

  it("keeps the newest helper log in the data folder before deleting temp attempts", () => {
    const tempRoot = join(dir, "tmp-logs");
    const older = join(tempRoot, "older");
    const newer = join(tempRoot, "newer");
    const dataDir = join(dir, "data");
    mkdirSync(older, { recursive: true });
    mkdirSync(newer, { recursive: true });
    writeFileSync(join(older, "apply.log"), "older log");
    writeFileSync(join(newer, "apply.log"), "newer log");
    const oldTime = new Date("2026-12-18T09:00:00.000Z");
    const newTime = new Date("2026-12-18T10:00:00.000Z");
    utimesSync(join(older, "apply.log"), oldTime, oldTime);
    utimesSync(join(newer, "apply.log"), newTime, newTime);

    cleanupUpdateFiles(tempRoot, undefined, dataDir);

    expect(existsSync(tempRoot)).toBe(false);
    expect(readFileSync(join(dataDir, "update-apply.log"), "utf8")).toBe("newer log");
  });
});
