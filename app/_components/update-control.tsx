"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import type { BobrbyUpdaterBridge } from "@/lib/update-bridge";
import { initialUpdateState, type UpdateState } from "@/lib/update-types";
import { updateBadge } from "@/lib/update-view";
import { appVersion } from "@/lib/version";

import { UpdateDialog } from "./update-dialog";

/** The bridge never changes during a page load, so there is nothing to subscribe to. */
const subscribeToNothing = (): (() => void) => () => {};
const bridgePresent = (): boolean =>
  typeof window !== "undefined" && window.bobrbyUpdater !== undefined;
const bridgeAbsentOnServer = (): boolean => false;

/**
 * The «Обновить программу» button and its modal dialog in the sidebar footer.
 *
 * Rendered only when Electron's preload bridge exists: a plain browser and
 * `npm run dev` have nothing to update, so no button appears there and the
 * server HTML matches the first client render. In the packaged app the
 * startup check already runs in Electron; if it found a newer release, the
 * dialog opens here on its own. Pressing the button opens the same dialog and
 * asks GitHub again when nothing newer is known yet.
 */
export function UpdateControl() {
  const present = useSyncExternalStore(subscribeToNothing, bridgePresent, bridgeAbsentOnServer);
  if (!present) return null;
  const bridge = typeof window === "undefined" ? undefined : window.bobrbyUpdater;
  if (bridge === undefined) return null;
  return <UpdateControlLive bridge={bridge} />;
}

function UpdateControlLive({ bridge }: { bridge: BobrbyUpdaterBridge }) {
  const [state, setState] = useState<UpdateState | null>(null);
  const [open, setOpen] = useState(false);
  /** The user closed the dialog in this run: never pop it open by itself again. */
  const autoBlocked = useRef(false);
  /** The version whose automatic offer already appeared, so it appears once. */
  const autoShownFor = useRef<string | null>(null);

  useEffect(() => {
    let alive = true;
    const apply = (next: UpdateState): void => {
      if (alive) setState(next);
    };
    const unsubscribe = bridge.onState(apply);
    void bridge.getState().then(apply).catch(() => {});
    return () => {
      alive = false;
      unsubscribe();
    };
  }, [bridge]);

  useEffect(() => {
    if (state === null) return;
    if (
      state.phase === "available" &&
      !state.dismissed &&
      !autoBlocked.current &&
      state.latestVersion !== null &&
      autoShownFor.current !== state.latestVersion
    ) {
      autoShownFor.current = state.latestVersion;
      setOpen(true);
    }
  }, [state]);

  const checkNow = useCallback(() => {
    void bridge.check().catch(() => {});
  }, [bridge]);

  const openFromButton = useCallback(() => {
    autoBlocked.current = false;
    setOpen(true);
    const phase = state?.phase;
    const needsCheck =
      state === null ||
      phase === "idle" ||
      phase === "upToDate" ||
      (phase === "error" && state?.error?.retry === "check");
    if (needsCheck) checkNow();
  }, [checkNow, state]);

  const closeDialog = useCallback(() => {
    setOpen(false);
    autoBlocked.current = true;
    if (state?.phase === "available") {
      void bridge.dismiss().catch(() => {});
    }
  }, [bridge, state]);

  const install = useCallback(() => {
    void bridge.downloadAndInstall().catch(() => {});
  }, [bridge]);

  const cancelDownload = useCallback(() => {
    void bridge.cancel().catch(() => {});
  }, [bridge]);

  const badge = state === null ? null : updateBadge(state);
  const shown = state ?? initialUpdateState(appVersion());

  return (
    <>
      <button type="button" className="sidebar-update" onClick={openFromButton}>
        Обновить программу
        {badge !== null && <span className="sidebar-update-badge">{badge}</span>}
      </button>
      <UpdateDialog
        open={open}
        state={shown}
        onInstall={install}
        onRetryCheck={checkNow}
        onCancelDownload={cancelDownload}
        onClose={closeDialog}
      />
    </>
  );
}
