import { registerPlugin } from "@capacitor/core";

import type { AndroidActions } from "../../lib/android-actions";

/** The native `BobrbyActionsPlugin` surface (`BobrbyActionsPlugin.java`). */
export interface BobrbyActionsNative {
  dial(options: { number: string }): Promise<{ ok: boolean; code?: string }>;
  share(options: { text: string; subject: string }): Promise<{ ok: boolean; code?: string }>;
}

export const BobrbyActions = registerPlugin<BobrbyActionsNative>("BobrbyActions");

const DIAL_ERROR = "Нет приложения для звонков";
const SHARE_ERROR = "Не удалось открыть окно «Поделиться»";

/**
 * Turns the native dialer and share-sheet commands into the shared
 * `AndroidActions` surface; a refusal from Android becomes a Russian error
 * the button shows beside itself.
 */
export function createNativeActionsBridge(
  plugin: BobrbyActionsNative = BobrbyActions,
): AndroidActions {
  return {
    async dial(number: string): Promise<void> {
      const result = await plugin.dial({ number });
      if (!result.ok) throw new Error(DIAL_ERROR);
    },
    async share(text: string, subject: string): Promise<void> {
      const result = await plugin.share({ text, subject });
      if (!result.ok) throw new Error(SHARE_ERROR);
    },
  };
}
