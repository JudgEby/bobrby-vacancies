import {
  app,
  BrowserWindow,
  dialog,
  Menu,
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
import { isSameOrigin } from "./url";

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

function createWindow(url: string): void {
  const window_ = new BrowserWindow({
    width: 1180,
    height: 820,
    minWidth: 900,
    minHeight: 600,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: "#ffffff",
    title: "Вакансии Бобруйска",
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
    },
  });
  window = window_;

  window_.once("ready-to-show", () => window_.show());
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

  void window_.loadURL(url);
}

async function start(): Promise<void> {
  if (DEV_URL === undefined || DEV_URL === "") {
    const exeDir = dirname(app.getPath("exe"));
    const dataDir = resolveAppDataDir({
      appData: app.getPath("appData"),
      exeDir,
      hasPortableMarker: existsSync(join(exeDir, "portable.marker")),
    });
    const port = await pickFreePort();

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
  }

  createWindow(baseUrl);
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
  // A retry must not leave the previous failed server running: it would keep
  // its port and its database handle for the rest of the session.
  if (server !== null) {
    await stopServer(server);
    server = null;
  }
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
    try {
      await start();
    } catch (error) {
      await startupFailed(error);
    }
  });
}
