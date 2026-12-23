import { mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

import { allowsInAppUpdates, bootFromDriver } from "../adapters/capacitor/boot";
import { migrateCapacitorDatabase } from "../adapters/capacitor/migrations";
import { createCapacitorRepositories } from "../adapters/capacitor/repositories";
import {
  createCapacitorUpdater,
  type CapacitorUpdater,
  type UpdateFeedHttp,
} from "../adapters/capacitor/updater";
import type {
  BobrbyUpdaterNative,
  UpdaterDownloadResult,
  UpdaterInstallResult,
  UpdaterProgressEvent,
} from "../adapters/capacitor/updater-native";
import { RELEASES_URL } from "../lib/update-release";
import type { BobrbyUpdaterBridge } from "../lib/update-types";
import { initialUpdateState, type UpdateState } from "../lib/update-types";
import { createNodeDriver } from "./helpers/sqlite-node-driver";
import { createTempStorage } from "./helpers/temp-storage";
import { publishUpdater } from "../web/src/native";

const APK_SIZE = 10;
const APK_SHA = "c".repeat(64);
const APK_PATH = "/cache/updates/Bobrby-Vacancies-1.2.0-android.apk";
const NOW = new Date("2026-12-19T12:00:00.000Z");

function apkRelease(
  version = "1.2.0",
  options: { name?: string; digest?: string | null } = {},
): Record<string, unknown> {
  const asset: Record<string, unknown> = {
    name: options.name ?? `Bobrby-Vacancies-${version}-android.apk`,
    browser_download_url: `https://dl.test/android-${version}.apk`,
    size: APK_SIZE,
  };
  if (options.digest !== null) asset.digest = options.digest ?? `sha256:${APK_SHA}`;
  return {
    tag_name: `v${version}`,
    body: "Что нового:\n- быстрее",
    assets: [asset],
  };
}

function releasePayload(
  version = "1.2.0",
  options: { name?: string; digest?: string | null } = {},
): unknown {
  return [apkRelease(version, options)];
}

interface DownloadOptions {
  url: string;
  sha256: string;
  name: string;
  totalBytes: number;
}

interface HarnessOptions {
  currentVersion?: string;
  payload?: unknown;
  releaseError?: Error;
  releaseStatus?: number;
  crawl?: () => boolean;
  installTimeoutMs?: number;
  download?: (
    options: DownloadOptions,
    progress: (event: UpdaterProgressEvent) => void,
  ) => Promise<UpdaterDownloadResult>;
  install?: (options: { path: string }) => Promise<UpdaterInstallResult>;
}

interface Harness {
  updater: CapacitorUpdater;
  states: UpdateState[];
  calls: { url: string; headers: Record<string, string> }[];
  downloads: DownloadOptions[];
  installs: string[];
  cancels: number;
  removedListeners: number;
  progress: (event: UpdaterProgressEvent) => void;
  options: HarnessOptions;
}

function createHarness(options: HarnessOptions = {}): Harness {
  const harness = {} as Harness;
  harness.states = [];
  harness.calls = [];
  harness.downloads = [];
  harness.installs = [];
  harness.cancels = 0;
  harness.removedListeners = 0;
  harness.options = options;
  let progressListener: ((event: UpdaterProgressEvent) => void) | null = null;
  harness.progress = (event) => progressListener?.(event);

  const http: UpdateFeedHttp = {
    async get(url, headers) {
      harness.calls.push({ url, headers });
      if (options.releaseError !== undefined) throw options.releaseError;
      return {
        status: options.releaseStatus ?? 200,
        data: options.payload ?? releasePayload(),
      };
    },
  };

  const native: BobrbyUpdaterNative = {
    async download(downloadOptions) {
      harness.downloads.push(downloadOptions);
      if (options.download !== undefined) {
        return options.download(downloadOptions, harness.progress);
      }
      harness.progress({ received: 5, total: APK_SIZE });
      harness.progress({ received: APK_SIZE, total: APK_SIZE });
      return { ok: true, path: APK_PATH, bytes: APK_SIZE };
    },
    async cancelDownload() {
      harness.cancels += 1;
    },
    async install(installOptions) {
      harness.installs.push(installOptions.path);
      if (options.install !== undefined) return options.install(installOptions);
      return { ok: true };
    },
    async addListener(_eventName, listener) {
      progressListener = listener;
      return {
        async remove() {
          harness.removedListeners += 1;
        },
      };
    },
  };

  harness.updater = createCapacitorUpdater({
    currentVersion: options.currentVersion ?? "1.0.0",
    syncRunning: options.crawl ?? (() => false),
    native,
    http,
    now: () => NOW,
    ...(options.installTimeoutMs === undefined
      ? {}
      : { installTimeoutMs: options.installTimeoutMs }),
  });
  harness.updater.onState((state) => harness.states.push(state));
  return harness;
}

function tick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 10));
}

const cleanups: (() => void)[] = [];
afterEach(() => {
  while (cleanups.length > 0) cleanups.pop()?.();
});

describe("createCapacitorUpdater", () => {
  it("starts idle with the running version", async () => {
    const harness = createHarness();
    expect(await harness.updater.getState()).toEqual(initialUpdateState("1.0.0"));
    await harness.updater.close();
  });

  it("offers the newer Android APK with its notes, digest and size", async () => {
    const harness = createHarness();
    const state = await harness.updater.check();

    expect(harness.calls).toEqual([
      {
        url: RELEASES_URL,
        headers: {
          Accept: "application/vnd.github+json",
          "User-Agent": "BobrbyVacancies-Updater",
        },
      },
    ]);
    expect(state).toMatchObject({
      phase: "available",
      currentVersion: "1.0.0",
      latestVersion: "1.2.0",
      notes: "Что нового:\n- быстрее",
      totalBytes: APK_SIZE,
      error: null,
    });
    await harness.updater.close();
  });

  it("keeps the previous state when the startup silent check fails", async () => {
    const harness = createHarness({ releaseError: new Error("offline") });
    harness.updater.startSilentCheck();
    await tick();
    expect(await harness.updater.getState()).toMatchObject({ phase: "idle", error: null });

    const manual = createHarness({ releaseStatus: 500 });
    const state = await manual.updater.check();
    expect(state).toMatchObject({
      phase: "error",
      error: { code: "network", retry: "check" },
    });
    await harness.updater.close();
    await manual.updater.close();
  });

  it("reports up-to-date and missing assets with the Android asset rules", async () => {
    const same = createHarness({ payload: releasePayload("1.0.0") });
    expect(await same.updater.check()).toMatchObject({
      phase: "upToDate",
      latestVersion: null,
    });

    const windowsOnly = createHarness({
      payload: releasePayload("1.2.0", { name: "Bobrby-Vacancies-Setup-1.2.0.exe" }),
    });
    expect(await windowsOnly.updater.check()).toMatchObject({
      phase: "upToDate",
      latestVersion: null,
    });

    const noDigest = createHarness({ payload: releasePayload("1.2.0", { digest: null }) });
    expect(await noDigest.updater.check()).toMatchObject({
      phase: "error",
      error: { code: "no-asset", retry: "check" },
    });
    await Promise.all([
      same.updater.close(),
      windowsOnly.updater.close(),
      noDigest.updater.close(),
    ]);
  });

  it("offers the newest Android release under a newer Windows-only release", async () => {
    const windowsOnly = apkRelease("1.4.1", { name: "Bobrby-Vacancies-Setup-1.4.1.exe" });
    const android = apkRelease("1.4.0");
    const harness = createHarness({ currentVersion: "1.3.0", payload: [windowsOnly, android] });
    expect(await harness.updater.check()).toMatchObject({
      phase: "available",
      latestVersion: "1.4.0",
      error: null,
    });
    await harness.updater.close();
  });

  it("marks the offer dismissed for this version in this run", async () => {
    const harness = createHarness();
    await harness.updater.check();
    const dismissed = await harness.updater.dismiss();
    expect(dismissed.dismissed).toBe(true);
    expect((await harness.updater.check()).dismissed).toBe(true);
    await harness.updater.close();
  });

  it("downloads with progress, verifies through the native bridge and installs the APK", async () => {
    const harness = createHarness();
    await harness.updater.check();
    harness.states.length = 0;

    const final = await harness.updater.downloadAndInstall();

    expect(harness.downloads).toEqual([
      {
        url: "https://dl.test/android-1.2.0.apk",
        sha256: APK_SHA,
        name: "Bobrby-Vacancies-1.2.0-android.apk",
        totalBytes: APK_SIZE,
      },
    ]);
    expect(harness.installs).toEqual([APK_PATH]);
    expect(harness.states.some((state) => state.phase === "downloading")).toBe(true);
    expect(
      harness.states.some(
        (state) =>
          state.phase === "downloading" &&
          state.receivedBytes === APK_SIZE &&
          state.totalBytes === APK_SIZE,
      ),
    ).toBe(true);
    expect(harness.states.some((state) => state.phase === "installing")).toBe(true);
    expect(final).toMatchObject({ phase: "available", error: null });
    await harness.updater.close();
  });

  it("refuses a bad digest or a failed download without installing", async () => {
    const checksum = createHarness({
      download: async () => ({ ok: false, code: "checksum", detail: "digest mismatch" }),
    });
    await checksum.updater.check();
    expect(await checksum.updater.downloadAndInstall()).toMatchObject({
      phase: "error",
      error: { code: "checksum", retry: "install" },
    });
    expect(checksum.installs).toEqual([]);

    const failed = createHarness({
      download: async () => ({ ok: false, code: "download", detail: "connection reset" }),
    });
    await failed.updater.check();
    expect(await failed.updater.downloadAndInstall()).toMatchObject({
      phase: "error",
      error: { code: "download", retry: "install", detail: "connection reset" },
    });
    expect(failed.installs).toEqual([]);

    await checksum.updater.close();
    await failed.updater.close();
  });

  it("cancels a pending download and ignores late progress after it", async () => {
    const releaser = { fn: null as ((result: UpdaterDownloadResult) => void) | null };
    const started = { fn: null as (() => void) | null };
    const downloadStarted = new Promise<void>((resolve) => {
      started.fn = resolve;
    });
    const harness = createHarness({
      download: () =>
        new Promise<UpdaterDownloadResult>((resolve) => {
          releaser.fn = resolve;
          started.fn?.();
        }),
    });
    await harness.updater.check();

    const pending = harness.updater.downloadAndInstall();
    await downloadStarted;
    expect((await harness.updater.getState()).phase).toBe("downloading");
    await harness.updater.cancel();
    expect(harness.cancels).toBe(1);
    harness.progress({ received: APK_SIZE, total: APK_SIZE });
    releaser.fn?.({ ok: false, code: "cancelled" });
    const final = await pending;

    expect(final).toMatchObject({
      phase: "available",
      latestVersion: "1.2.0",
      receivedBytes: 0,
      totalBytes: APK_SIZE,
      error: null,
    });
    expect(harness.installs).toEqual([]);
    await harness.updater.close();
  });

  it("does not install when the download finishes after the user cancelled", async () => {
    const releaser = { fn: null as ((result: UpdaterDownloadResult) => void) | null };
    const started = { fn: null as (() => void) | null };
    const downloadStarted = new Promise<void>((resolve) => {
      started.fn = resolve;
    });
    const harness = createHarness({
      download: () =>
        new Promise<UpdaterDownloadResult>((resolve) => {
          releaser.fn = resolve;
          started.fn?.();
        }),
    });
    await harness.updater.check();

    const pending = harness.updater.downloadAndInstall();
    await downloadStarted;
    await harness.updater.cancel();
    releaser.fn?.({ ok: true, path: APK_PATH, bytes: APK_SIZE });
    const final = await pending;

    expect(final).toMatchObject({ phase: "available", error: null });
    expect(harness.installs).toEqual([]);

    harness.options.download = undefined;
    const retry = await harness.updater.downloadAndInstall();
    expect(harness.downloads).toHaveLength(2);
    expect(harness.installs).toEqual([APK_PATH]);
    expect(retry.phase).toBe("available");
    await harness.updater.close();
  });

  it("ends the installing wait with a retryable error when the installer call never answers", async () => {
    const harness = createHarness({
      installTimeoutMs: 25,
      install: () => new Promise<UpdaterInstallResult>(() => {}),
    });
    await harness.updater.check();

    const final = await harness.updater.downloadAndInstall();

    expect(final).toMatchObject({
      phase: "error",
      error: { code: "install", retry: "install" },
    });
    expect(final.error?.detail).toContain("did not answer");
    await harness.updater.close();
  });

  it("has no duplicated network-error ternary left in the updater source", () => {
    const source = readFileSync(
      join(__dirname, "..", "adapters", "capacitor", "updater.ts"),
      "utf8",
    );
    expect(source).not.toMatch(/\?\s*"network"\s*:\s*"network"/);
  });

  it("refuses to start while a crawl runs and retries once it has stopped", async () => {
    let crawling = true;
    const harness = createHarness({ crawl: () => crawling });
    await harness.updater.check();

    const blocked = await harness.updater.downloadAndInstall();
    expect(blocked).toMatchObject({
      phase: "error",
      error: { code: "crawl-running", retry: "install" },
    });
    expect(harness.downloads).toEqual([]);
    expect(harness.installs).toEqual([]);

    crawling = false;
    const final = await harness.updater.downloadAndInstall();
    expect(harness.downloads).toHaveLength(1);
    expect(harness.installs).toEqual([APK_PATH]);
    expect(final.phase).toBe("available");
    await harness.updater.close();
  });

  it("stops before installing if a crawl starts during the download, then retries without downloading again", async () => {
    let crawling = false;
    const harness = createHarness({
      crawl: () => crawling,
      download: async (_options, progress) => {
        progress({ received: APK_SIZE, total: APK_SIZE });
        crawling = true;
        return { ok: true, path: APK_PATH, bytes: APK_SIZE };
      },
    });
    await harness.updater.check();

    const blocked = await harness.updater.downloadAndInstall();
    expect(blocked).toMatchObject({
      phase: "error",
      error: { code: "crawl-running", retry: "install" },
    });
    expect(harness.installs).toEqual([]);

    crawling = false;
    const final = await harness.updater.downloadAndInstall();
    expect(harness.downloads).toHaveLength(1);
    expect(harness.installs).toEqual([APK_PATH]);
    expect(final.phase).toBe("available");
    await harness.updater.close();
  });

  it("keeps the verified APK across the permission retry without downloading again", async () => {
    let installsCount = 0;
    const harness = createHarness({
      install: async () => {
        installsCount += 1;
        return installsCount === 1 ? { ok: false, code: "permission" } : { ok: true };
      },
    });
    await harness.updater.check();

    const first = await harness.updater.downloadAndInstall();
    expect(first).toMatchObject({
      phase: "error",
      error: { code: "permission", retry: "install" },
    });
    expect(harness.downloads).toHaveLength(1);
    expect(harness.installs).toEqual([APK_PATH]);

    const final = await harness.updater.downloadAndInstall();
    expect(final.phase).toBe("available");
    expect(harness.downloads).toHaveLength(1);
    expect(harness.installs).toEqual([APK_PATH, APK_PATH]);
    await harness.updater.close();
  });

  it("reports installer failures and downloads again after a missing cached file", async () => {
    const results: UpdaterInstallResult[] = [
      { ok: false, code: "launch", detail: "no activity" },
      { ok: false, code: "missing" },
      { ok: true },
    ];
    let attempt = 0;
    const harness = createHarness({
      install: async () => results[attempt++] ?? { ok: true },
    });
    await harness.updater.check();

    expect(await harness.updater.downloadAndInstall()).toMatchObject({
      phase: "error",
      error: { code: "install", retry: "install", detail: "no activity" },
    });
    expect(await harness.updater.downloadAndInstall()).toMatchObject({
      phase: "error",
      error: { code: "install", retry: "install" },
    });
    const final = await harness.updater.downloadAndInstall();
    expect(final.phase).toBe("available");
    expect(harness.downloads).toHaveLength(2);
    expect(harness.installs).toEqual([APK_PATH, APK_PATH, APK_PATH]);
    await harness.updater.close();
  });

  it("unsubscribes listeners and removes the native progress listener on close", async () => {
    const harness = createHarness();
    let notified = 0;
    const unsubscribe = harness.updater.onState(() => {
      notified += 1;
    });
    unsubscribe();
    await harness.updater.check();
    expect(notified).toBe(0);
    await harness.updater.close();
    expect(harness.removedListeners).toBe(1);
  });
});

async function openBootHarness(): Promise<{
  driver: ReturnType<typeof createNodeDriver>;
  storage: ReturnType<typeof createTempStorage>;
  file: string;
  dir: string;
}> {
  const dir = mkdtempSync(join(tmpdir(), "bobrby-cap-updater-boot-"));
  const file = join(dir, "databases", "app.db");
  mkdirSync(join(dir, "databases"), { recursive: true });
  const driver = createNodeDriver(file);
  cleanups.push(() => {
    driver.dispose();
    rmSync(dir, { recursive: true, force: true });
  });
  const storage = createTempStorage(file);
  await migrateCapacitorDatabase(driver, storage);
  return { driver, storage, file, dir };
}

describe("development build updater wiring", () => {
  it("keeps the in-app updater off for -dev builds and on for release builds", () => {
    expect(allowsInAppUpdates("1.3.0-dev")).toBe(false);
    expect(allowsInAppUpdates("1.3.0")).toBe(true);
  });
});

describe("Capacitor boot updater wiring", () => {
  it("hands the updater factory repos and a crawl check, returns the updater and closes it", async () => {
    const { driver, storage } = await openBootHarness();
    const closed = { count: 0 };
    const fakeUpdater = {
      startSilentCheck: () => {},
      close: async () => {
        closed.count += 1;
      },
    } as unknown as CapacitorUpdater;
    const captured: {
      syncRunning: (() => Promise<boolean>) | null;
      repos: ReturnType<typeof createCapacitorRepositories> | null;
    } = { syncRunning: null, repos: null };

    const booted = await bootFromDriver(driver, {
      storage,
      http: { async getText() { return ""; } },
      createEngine: () => ({ async recognise() { return ""; }, async close() {} }),
      now: () => NOW,
      watchAppState: async () => ({ remove: async () => {} }),
      createUpdater: ({ repos, syncRunning }) => {
        captured.repos = repos;
        captured.syncRunning = syncRunning;
        return fakeUpdater;
      },
    });

    expect(booted.updater).toBe(fakeUpdater);
    expect(await captured.syncRunning?.()).toBe(false);
    await captured.repos?.syncRuns.start(77, NOW);
    expect(await captured.syncRunning?.()).toBe(true);

    await booted.close();
    expect(closed.count).toBe(1);
  });

  it("still boots when the updater factory fails, and publishes the updater on the window", async () => {
    const { driver, storage } = await openBootHarness();
    const logs: string[] = [];
    const booted = await bootFromDriver(driver, {
      storage,
      http: { async getText() { return ""; } },
      createEngine: () => ({ async recognise() { return ""; }, async close() {} }),
      now: () => NOW,
      watchAppState: async () => ({ remove: async () => {} }),
      log: (line) => logs.push(line),
      createUpdater: () => {
        throw new Error("updater boom");
      },
    });
    expect(booted.updater).toBeUndefined();
    expect(logs.some((line) => line.includes("updater boom"))).toBe(true);
    await booted.close();

    const silent: string[] = [];
    const updater = {
      startSilentCheck: () => silent.push("silent"),
      close: async () => {},
    } as unknown as CapacitorUpdater;
    const win: { bobrbyUpdater?: BobrbyUpdaterBridge } = {};
    publishUpdater(updater, win);
    expect(win.bobrbyUpdater).toBe(updater);
    expect(silent).toEqual(["silent"]);
    publishUpdater(undefined, win);
    expect(win.bobrbyUpdater).toBe(updater);
  });
});
