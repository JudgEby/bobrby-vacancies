import { Capacitor } from "@capacitor/core";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "@/app/globals.css";
import { httpAppDataClient } from "@/app/_data/http-client";

import { App } from "./app";
import { chooseRuntime, type NativeRuntime } from "./client-choice";

const root = document.getElementById("root");
if (root === null) throw new Error("missing #root");

/** A migration error is already Russian; anything else gets the generic line. */
function bootMessage(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  return /[А-Яа-яЁё]/.test(message) ? message : "Не удалось открыть базу данных.";
}

/**
 * On Android the database is opened, migrated and reconciled before the first
 * screen renders; the native modules load only through the dynamic import, so
 * the plain browser build keeps using the HTTP client.
 */
async function start(): Promise<void> {
  const httpRuntime: NativeRuntime = {
    client: httpAppDataClient,
    subscribeResume: () => () => {},
  };
  try {
    const runtime = await chooseRuntime(
      Capacitor.isNativePlatform(),
      () => import("./native").then((module) => module.bootNative()),
      httpRuntime,
      typeof window !== "undefined" ? window.bobrbyApp : undefined,
    );
    createRoot(root as HTMLElement).render(
      <StrictMode>
        <App
          client={runtime.client}
          subscribeResume={runtime.subscribeResume}
          deviceSyncRole={runtime.deviceSyncRole}
          guestSyncBridge={runtime.guestSyncBridge}
          actions={runtime.actions}
        />
      </StrictMode>,
    );
  } catch (error) {
    createRoot(root as HTMLElement).render(
      <main className="shell">
        <div className="empty">
          <h2>Не удалось открыть базу данных.</h2>
          <p>{bootMessage(error)}</p>
        </div>
      </main>,
    );
  }
}

void start();
