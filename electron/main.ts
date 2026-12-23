import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  net,
  protocol,
  screen,
  shell,
  type MenuItemConstructorOptions,
} from "electron";
import { existsSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

import { closeDatabase, getDatabase } from "../lib/db";
import { getRepositories } from "../lib/repositories";
import { getSetting, parseTheme, THEME_DEFAULT, THEME_KEY } from "../lib/settings";
import { themePaper } from "../lib/theme";
import { createDesktopBackend, type DesktopBackend } from "./app-backend";
import { APP_INDEX_URL, APP_SCHEME, isAppUrl, resolveAppAsset } from "./app-protocol";
import { resolveAppDataDir } from "./data-dir";
import { createDeviceSyncController } from "./device-sync-controller";
import { startupDetail } from "./diagnostics";
import type { DesktopDeviceSyncController } from "../lib/device-sync-types";
import { quitDialogs } from "./quit-dialogs";
import { isSameOrigin } from "./url";
import { cleanupUpdateFiles, createUpdater, type Updater } from "./updater";
import {
  loadWindowState,
  MIN_HEIGHT,
  MIN_WIDTH,
  resolveWindowPlacement,
  saveWindowState,
  type Monitor,
} from "./window-state";

/**
 * The desktop shell: one window on the static UI build, the shared core in
 * this process behind one IPC bridge, and one crawl child at a time. The
 * window never loads remote content — only the app's own `app://` scheme or,
 * during development, the dev server on localhost.
 */
const DEV_URL = process.env.BOBRBY_DEV_URL;
const isDev = DEV_URL !== undefined && DEV_URL !== "";

// Must run before the app is ready; the custom scheme behaves like a secure
// origin so ES module scripts and relative assets load from the package.
protocol.registerSchemesAsPrivileged([
  { scheme: APP_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);

let window: BrowserWindow | null = null;
let currentUrl = "";
/** The background the window paints before its page loads; the saved theme updates it at start. */
let windowBackground = themePaper(THEME_DEFAULT);
let quitting = false;
/** Where the window's last place and size are remembered; set once in `start`. */
let windowStateFile: string | null = null;
/** The in-app update engine; null in development, where there is nothing to update. */
let updater: Updater | null = null;
/** The desktop data layer this window talks to over IPC; null before a successful start. */
let backend: DesktopBackend | null = null;
/** Starts and stops the phone receiver; lives as long as this process's database. */
let deviceSyncController: DesktopDeviceSyncController | null = null;

function menuTemplate(): MenuItemConstructorOptions[] {
  return [
    {
      label: "Файл",
      submenu: [{ role: "quit", label: "Выход" }],
    },
    {
      label: "Правка",
      submenu: [
        { role: "undo", label: "Отменить" },
        { role: "redo", label: "Повторить" },
        { type: "separator" },
        { role: "cut", label: "Вырезать" },
        { role: "copy", label: "Копировать" },
        { role: "paste", label: "Вставить" },
        { role: "selectAll", label: "Выделить всё" },
      ],
    },
    {
      label: "Вид",
      submenu: [
        { role: "reload", label: "Обновить страницу" },
        { type: "separator" },
        { role: "resetZoom", label: "Обычный масштаб" },
        { role: "zoomIn", label: "Увеличить" },
        { role: "zoomOut", label: "Уменьшить" },
      ],
    },
  ];
}

function isWebLink(url: string): boolean {
  return url.startsWith("http://") || url.startsWith("https://");
}

/** Whether a navigation target belongs to the loaded app, not a foreign page. */
function isInternalTarget(target: string): boolean {
  if (isDev) return isSameOrigin(target, DEV_URL as string);
  return isAppUrl(target);
}

/** The monitor work areas, primary first, as the placement rules expect. */
function monitorWorkAreas(): Monitor[] {
  const primary = screen.getPrimaryDisplay();
  return [
    primary,
    ...screen.getAllDisplays().filter((display) => display.id !== primary.id),
  ].map((display) => display.workArea);
}

/** Remembers where the window is right now, so the next start opens it the same. */
function saveWindowPlace(window_: BrowserWindow): void {
  if (windowStateFile === null) return;
  const bounds = window_.getNormalBounds();
  saveWindowState(windowStateFile, {
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    isMaximized: window_.isMaximized(),
  });
}

function createWindow(initialUrl: string, backgroundColor: string = windowBackground): void {
  // A saved place from a monitor that is gone (or a damaged file) falls back to
  // a centred default window instead of one lost behind the screen edge.
  const saved = windowStateFile === null ? null : loadWindowState(windowStateFile);
  const placement = resolveWindowPlacement(saved, monitorWorkAreas());

  const webPreferences: Electron.WebPreferences = {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
  };
  // The preload bridge exists only in the packaged app; development and a
  // plain browser have no updater or IPC data layer to talk to.
  if (!isDev) webPreferences.preload = join(__dirname, "preload.cjs");

  const window_ = new BrowserWindow({
    x: placement.x,
    y: placement.y,
    width: placement.width,
    height: placement.height,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    autoHideMenuBar: true,
    backgroundColor,
    title: "Вакансии Бобруйска",
    webPreferences,
  });
  window = window_;
  currentUrl = initialUrl;

  window_.once("ready-to-show", () => {
    if (placement.isMaximized) window_.maximize();
    window_.show();
  });
  window_.on("close", () => saveWindowPlace(window_));
  window_.on("closed", () => {
    window = null;
  });

  // Links to bobr.by belong in the user's browser: the app has no address bar
  // and no way back, so opening them inside would trap the user.
  window_.webContents.setWindowOpenHandler(({ url: target }) => {
    if (isWebLink(target)) void shell.openExternal(target);
    return { action: "deny" };
  });
  window_.webContents.on("will-navigate", (event, target) => {
    if (isInternalTarget(target)) return;
    event.preventDefault();
    if (isWebLink(target)) void shell.openExternal(target);
  });

  void window_.loadURL(initialUrl);
}

function liveWindow(): BrowserWindow | null {
  return window !== null && !window.isDestroyed() ? window : null;
}

/** Serves the packaged static build through the app's own scheme. */
function registerAppProtocol(): void {
  const webRoot = join(process.resourcesPath, "web");
  protocol.handle(APP_SCHEME, (request) => {
    const file = resolveAppAsset(request.url, webRoot);
    if (file === null) return new Response("Not found", { status: 404 });
    try {
      if (!statSync(file).isFile()) return new Response("Not found", { status: 404 });
    } catch {
      return new Response("Not found", { status: 404 });
    }
    return net.fetch(pathToFileURL(file).toString());
  });
}

async function start(): Promise<void> {
  if (isDev) {
    // Development has no packaged data folder: Electron's own profile keeps it.
    windowStateFile = join(app.getPath("userData"), "window.json");
    createWindow(DEV_URL as string);
    return;
  }

  const exeDir = dirname(app.getPath("exe"));
  const exePath = app.getPath("exe");
  const hasPortableMarker = existsSync(join(exeDir, "portable.marker"));
  const dataDir = resolveAppDataDir({
    appData: app.getPath("appData"),
    exeDir,
    hasPortableMarker,
  });
  // Beside the database, so a portable folder carries its window place too.
  windowStateFile = join(dataDir, "window.json");

  const updateTempRoot = join(app.getPath("temp"), "bobrby-vacancies-update");
  cleanupUpdateFiles(updateTempRoot, hasPortableMarker ? exeDir : undefined, dataDir);

  // The database and the crawl child both live in the data folder, and the
  // crawl bundle ships next to its own dependency tree in resources/sync.
  process.env.BOBRBY_DATA_DIR = dataDir;
  process.env.BOBRBY_SYNC_ENTRY = join(process.resourcesPath, "sync", "sync.cjs");
  let savedTheme = THEME_DEFAULT;
  try {
    const db = getDatabase();
    const repos = getRepositories();
    savedTheme = parseTheme(getSetting(db, THEME_KEY)) ?? THEME_DEFAULT;
    deviceSyncController = createDeviceSyncController({ repositories: repos });
    backend = createDesktopBackend({ db, repos, deviceSync: deviceSyncController });
  } catch (error) {
    closeDatabase();
    backend = null;
    deviceSyncController = null;
    throw error;
  }

  updater = createUpdater({
    currentVersion: app.getVersion(),
    flavor: hasPortableMarker ? "portable" : "installed",
    tempRoot: updateTempRoot,
    exePath,
    crawlRunning: () => backend?.crawlRunning() ?? false,
    quit: quitForUpdate,
    onChange: (state) => {
      const win = liveWindow();
      if (win !== null) win.webContents.send("updater:state", state);
    },
  });

  windowBackground = themePaper(savedTheme);
  createWindow(APP_INDEX_URL, windowBackground);
  // Startup check is silent: offline or GitHub down looks like any other launch.
  void updater?.check({ silent: true });
}

/** Brings the window back, recreating it when the user closed it. */
function showWindow(): void {
  if (window !== null && !window.isDestroyed()) {
    if (window.isMinimized()) window.restore();
    window.focus();
    return;
  }
  if (currentUrl !== "") createWindow(currentUrl);
}

/**
 * Closes the program for the update helper. The crawl was already checked
 * before the download and again before starting the helper, so no confirmation
 * dialog is needed here; closing the database handle lets the helper work on a
 * free file as soon as this process exits.
 */
function quitForUpdate(): void {
  quitting = true;
  void deviceSyncController?.closeServer();
  deviceSyncController = null;
  closeDatabase();
  backend = null;
  app.quit();
}

/** Wires the preload bridge's calls to this run's updater; only the app window may call them. */
function registerUpdaterIpc(): void {
  const forWindow = (event: Electron.IpcMainInvokeEvent): Updater => {
    if (updater === null || window === null || event.sender !== window.webContents) {
      throw new Error("update request from an unexpected sender");
    }
    return updater;
  };
  ipcMain.handle("updater:get-state", (event) => forWindow(event).getState());
  ipcMain.handle("updater:check", (event) => forWindow(event).check());
  ipcMain.handle("updater:install", (event) => forWindow(event).downloadAndInstall());
  ipcMain.handle("updater:cancel", (event) => {
    const active = forWindow(event);
    active.cancel();
    return active.getState();
  });
  ipcMain.handle("updater:dismiss", (event) => forWindow(event).dismiss());
}

/** Wires the renderer's data requests to the desktop backend; only the app window may call them. */
function registerAppIpc(): void {
  ipcMain.handle("app:invoke", (event, method: string, payload?: unknown) => {
    if (backend === null || window === null || event.sender !== window.webContents) {
      throw new Error("app request from an unexpected sender");
    }
    return backend.invoke(method, payload);
  });
}

async function confirmQuit(): Promise<void> {
  const warnings = quitDialogs({
    crawl: backend !== null && backend.crawlRunning(),
    sync: deviceSyncController?.isSyncing() ?? false,
  });
  for (const warning of warnings) {
    const answer = await dialog.showMessageBox({
      type: "question",
      title: "Вакансии Бобруйска",
      message: warning.message,
      detail: warning.detail,
      buttons: [...warning.buttons],
      defaultId: warning.defaultId,
      cancelId: warning.cancelId,
      noLink: true,
    });
    if (answer.response !== 0) {
      showWindow();
      return;
    }
    if (warning.kind === "crawl") backend?.cancelCrawl();
  }

  quitting = true;
  await deviceSyncController?.closeServer();
  deviceSyncController = null;
  closeDatabase();
  backend = null;
  app.quit();
}

async function startupFailed(error: unknown): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  const answer = await dialog.showMessageBox({
    type: "error",
    title: "Вакансии Бобруйска",
    message: "Не удалось запустить программу",
    detail: startupDetail(message),
    buttons: ["Повторить", "Закрыть"],
    defaultId: 0,
    cancelId: 1,
    noLink: true,
  });
  if (answer.response !== 0) {
    quitting = true;
    app.quit();
    return;
  }
  // A retry must not keep a half-open handle or the failed backend around.
  void deviceSyncController?.closeServer();
  deviceSyncController = null;
  closeDatabase();
  backend = null;
  updater = null;
  try {
    await start();
  } catch (retryError) {
    await startupFailed(retryError);
  }
}

const gotLock = app.requestSingleInstanceLock();

if (!gotLock) {
  app.quit();
} else {
  app.setAppUserModelId("com.judgeby.bobrbyvacancies");

  app.on("second-instance", () => {
    showWindow();
  });

  app.on("window-all-closed", () => {
    app.quit();
  });

  app.on("before-quit", (event) => {
    if (quitting) return;
    event.preventDefault();
    void confirmQuit();
  });

  void app.whenReady().then(async () => {
    Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate()));
    registerUpdaterIpc();
    registerAppIpc();
    if (!isDev) registerAppProtocol();
    try {
      await start();
    } catch (error) {
      await startupFailed(error);
    }
  });
}
