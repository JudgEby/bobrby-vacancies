import type { BobrbyUpdaterBridge } from "./update-types";

declare global {
  interface Window {
    /**
     * Exposed by `electron/preload.ts` in the packaged desktop app only. Absent
     * in a plain browser and in `npm run dev`; the sidebar checks for it.
     */
    bobrbyUpdater?: BobrbyUpdaterBridge;
  }
}

export type { BobrbyUpdaterBridge };
