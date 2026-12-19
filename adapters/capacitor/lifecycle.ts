import { App } from "@capacitor/app";

/** The bit of the `@capacitor/app` plugin the lifecycle needs. */
export interface AppStateApp {
  addListener(
    eventName: "appStateChange",
    listener: (state: { isActive: boolean }) => void,
  ): Promise<{ remove(): Promise<void> }>;
}

export interface AppStateSubscription {
  remove(): Promise<void>;
}

/**
 * Listens for the Android app moving between foreground and background. Going
 * to the background requests nothing (no wake lock, no foreground service);
 * coming back to the front notifies the caller so it can refresh and reconcile.
 */
export async function watchAppState(
  listener: (active: boolean) => void,
  app: AppStateApp = App as unknown as AppStateApp,
): Promise<AppStateSubscription> {
  return app.addListener("appStateChange", ({ isActive }) => listener(isActive));
}
