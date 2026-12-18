import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  screen,
  shell,
  type MenuItemConstructorOptions,
} from "electron";
import { existsSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";

import { resolveAppDataDir } from "./data-dir";
import { startupDetail } from "./diagnostics";
import { pickFreePort } from "./port";
import { crawlRunning } from "./quit";
import { startServer, stopServer, waitForServer, type ServerHandle } from "./server";
import { splashUrl } from "./splash";
import { startupAborted } from "./startup";
import { cleanupUpdateFiles, createUpdater, type Updater } from "./updater";
import { isSameOrigin } from "./url";
import {
  loadWindowState,
  MIN_HEIGHT,
  MIN_WIDTH,
  resolveWindowPlacement,
  saveWindowState,
  type Monitor,
} from "./window-state";

/**
 * The desktop shell: one window, one local server behind it, one crawl child
 * at a time. The window never loads remote content — only the loopback server
 * or, during development, the dev server on localhost.
 */
const DEV_URL = process.env.BOBRBY_DEV_URL;

let server: ServerHandle | null = null;
let window: BrowserWindow | null = null;
let baseUrl = DEV_URL ?? "";
let quitting = false;
/** Where the window's last place and size are remembered; set once in `start`. */
let windowStateFile: string | null = null;
/** The in-app update engine; null in development, where there is nothing to update. */
let updater: Updater | null = null;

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

function createWindow(initialUrl: string): void {
  // A saved place from a monitor that is gone (or a damaged file) falls back to
  // a centred default window instead of one lost behind the screen edge.
  const saved = windowStateFile === null ? null : loadWindowState(windowStateFile);
  const placement = resolveWindowPlacement(saved, monitorWorkAreas());

  const webPreferences: Electron.WebPreferences = {
    nodeIntegration: false,
    contextIsolation: true,
    sandbox: true,
  };
  // The updater bridge exists only in the packaged app; development and a
  // plain browser have no updater to talk to, so the sidebar hides its button.
  if (updater !== null) webPreferences.preload = join(__dirname, "preload.cjs");

  const window_ = new BrowserWindow({
    x: placement.x,
    y: placement.y,
    width: placement.width,
    height: placement.height,
    minWidth: MIN_WIDTH,
    minHeight: MIN_HEIGHT,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#fbf8f2",
    title: "Вакансии Бобруйска",
    webPreferences,
  });
  window = window_;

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
    if (isSameOrigin(target, baseUrl)) return;
    event.preventDefault();
    if (isWebLink(target)) void shell.openExternal(target);
  });

  void window_.loadURL(initialUrl);
}

function liveWindow(): BrowserWindow | null {
  return window !== null && !window.isDestroyed() ? window : null;
}

/** Loads a URL into the window when it still exists; the user may have closed it. */
function loadInWindow(url: string): void {
  const win = liveWindow();
  if (win === null) return;
  void win.loadURL(url);
}

async function start(): Promise<void> {
  if (DEV_URL !== undefined && DEV_URL !== "") {
    // Development has no packaged data folder: Electron's own profile keeps it.
    windowStateFile = join(app.getPath("userData"), "window.json");
    createWindow(DEV_URL);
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
  updater = createUpdater({
    currentVersion: app.getVersion(),
    flavor: hasPortableMarker ? "portable" : "installed",
    tempRoot: updateTempRoot,
    exePath,
    crawlRunning: () => crawlRunning(baseUrl),
    quit: quitForUpdate,
    onChange: (state) => {
      const win = liveWindow();
      if (win !== null) win.webContents.send("updater:state", state);
    },
  });

  // The window appears before the server starts so the user sees the splash at
  // once; the same window swaps to the app when the server answers. A retry
  // after a failed start reloads the splash instead of opening a second window.
  if (liveWindow() === null) createWindow(splashUrl());
  else loadInWindow(splashUrl());

  const port = await pickFreePort();
  // The user may have closed the splash while the port was being picked:
  // starting a server now would leave an invisible child behind the quit.
  if (startupAborted(quitting, liveWindow() !== null)) return;

  baseUrl = `http://127.0.0.1:${port}`;
  server = startServer({
    appDir: join(process.resourcesPath, "next"),
    dataDir,
    port,
    syncEntry: join(process.resourcesPath, "sync", "sync.cjs"),
    // The packager's app filter strips every `node_modules` path, including
    // extraResources, so both dependency trees are named `deps` and found
    // through NODE_PATH. The server passes this environment on to the crawl.
    env: {
      NODE_PATH: [
        join(process.resourcesPath, "next", "deps"),
        join(process.resourcesPath, "sync", "deps"),
      ].join(delimiter),
    },
  });
  await waitForServer(port, 30_000, 200, server.stderrTail);
  loadInWindow(baseUrl);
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
  if (baseUrl !== "") createWindow(baseUrl);
}

/** Stops the crawl through the server, so its lock row closes with it. */
async function cancelCrawl(): Promise<void> {
  try {
    await fetch(`${baseUrl}/api/sync/cancel`, {
      method: "POST",
      signal: AbortSignal.timeout(3_000),
    });
  } catch {
    // The crawl may already be gone; the quit must not wait for it.
  }
}

/**
 * Closes the program for the update helper. The crawl was already checked
 * before the download and again before starting the helper, so no confirmation
 * dialog is needed here; stopping the local server releases the database file.
 */
async function quitForUpdate(): Promise<void> {
  quitting = true;
  await stopServerIfRunning();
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

async function confirmQuit(): Promise<void> {
  if (server !== null) {
    const running = await crawlRunning(baseUrl);
    if (running) {
      const answer = await dialog.showMessageBox({
        type: "question",
        title: "Вакансии Бобруйска",
        message: "Идёт сбор вакансий",
        detail:
          "Если закрыть программу сейчас, сбор прервётся. При следующем запуске его можно начать заново кнопкой «Обновить».",
        buttons: ["Закрыть программу", "Отмена"],
        defaultId: 1,
        cancelId: 1,
        noLink: true,
      });
      if (answer.response !== 0) {
        showWindow();
        return;
      }
      await cancelCrawl();
    }
  }

  quitting = true;
  if (server !== null) await stopServer(server);
  app.quit();
}

/** Stops the local server if one is running, and forgets its handle. */
async function stopServerIfRunning(): Promise<void> {
  if (server === null) return;
  await stopServer(server);
  server = null;
}

async function startupFailed(error: unknown): Promise<void> {
  // The user closed the splash (or the app is already quitting): there is no
  // window to hang a dialog on, and the failed start must not keep the app alive.
  // Stop the server here as well: the quit path's own stop may be racing us.
  if (startupAborted(quitting, liveWindow() !== null)) {
    quitting = true;
    await stopServerIfRunning();
    app.quit();
    return;
  }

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
  // A retry must not leave the previous failed server running: it would keep
  // its port and its database handle for the rest of the session.
  await stopServerIfRunning();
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
    try {
      await start();
    } catch (error) {
      await startupFailed(error);
    }
  });
}
