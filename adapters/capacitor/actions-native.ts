import { registerPlugin } from "@capacitor/core";

import type { AndroidActions } from "../../lib/android-actions";

/** The native `BobrbyActionsPlugin` surface (`BobrbyActionsPlugin.java`). */
export interface BobrbyActionsNative {
  dial(options: { number: string }): Promise<{ ok: boolean; code?: string }>;
  share(options: { text: string; subject: string }): Promise<{ ok: boolean; code?: string }>;
}

export const BobrbyActions = registerPlugin<BobrbyActionsNative>("BobrbyActions");

const NUMBER_ERROR = "Номер не распознан";
const DIAL_ERROR = "Нет приложения для звонков";
const SHARE_ERROR = "Не удалось открыть окно «Поделиться»";

/**
 * Turns the native dialer and share-sheet commands into the shared
 * `AndroidActions` surface; a refusal from Android becomes a Russian error
 * the button shows beside itself. A phone text without a single digit is
 * refused before the dialer is asked: the dialer exists, the number is
 * simply missing.
 */
export function createNativeActionsBridge(
  plugin: BobrbyActionsNative = BobrbyActions,
): AndroidActions {
  return {
    async dial(number: string): Promise<void> {
      const cleaned = number.replace(/[^\d+]/g, "");
      if (!/\d/.test(cleaned)) throw new Error(NUMBER_ERROR);
      const result = await plugin.dial({ number: cleaned });
      if (!result.ok) {
        if (result.code === "no-number") throw new Error(NUMBER_ERROR);
        throw new Error(DIAL_ERROR);
      }
    },
    async share(text: string, subject: string): Promise<void> {
      const result = await plugin.share({ text, subject });
      if (!result.ok) throw new Error(SHARE_ERROR);
    },
  };
}
