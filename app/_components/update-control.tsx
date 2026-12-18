"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";

import type { BobrbyUpdaterBridge } from "@/lib/update-bridge";
import { initialUpdateState, type UpdateState } from "@/lib/update-types";
import {
  updateFooterButton,
  updateNeedsCheck,
  type UpdateFooterOffer,
} from "@/lib/update-view";
import { appVersion } from "@/lib/version";

import { UpdateDialog } from "./update-dialog";

/** The bridge never changes during a page load, so there is nothing to subscribe to. */
const subscribeToNothing = (): (() => void) => () => {};
const bridgePresent = (): boolean =>
  typeof window !== "undefined" && window.bobrbyUpdater !== undefined;
const bridgeAbsentOnServer = (): boolean => false;

export interface UpdateController {
  /** Offer data while the footer button should show; null hides it. */
  offer: UpdateFooterOffer | null;
  /** Opens the modal and checks GitHub when the state has no fresh answer yet. */
  open: () => void;
}

/** Shared by the sidebar's two update buttons; exported so tests can render them alone. */
export const UpdateControllerContext = createContext<UpdateController | null>(null);

/**
 * Owns the in-app updater state for the sidebar.
 *
 * Rendered only around the sidebar's views, with one dialog at the aside's
 * root so the modal still opens when the settings view is the visible one.
 * Without Electron's preload bridge (a plain browser, `npm run dev`, the
 * server render) the context is null and both buttons stay out of the HTML.
 */
export function UpdateProvider({ children }: { children: ReactNode }) {
  const present = useSyncExternalStore(
    subscribeToNothing,
    bridgePresent,
    bridgeAbsentOnServer,
  );
  const bridge = present && typeof window !== "undefined" ? window.bobrbyUpdater : undefined;
  return (
    <UpdateProviderLive bridge={bridge}>
      {children}
    </UpdateProviderLive>
  );
}

function UpdateProviderLive({
  bridge,
  children,
}: {
  bridge: BobrbyUpdaterBridge | undefined;
  children: ReactNode;
}) {
  const [state, setState] = useState<UpdateState | null>(null);
  const [open, setOpen] = useState(false);
  /** The user closed the dialog in this run: never pop it open by itself again. */
  const autoBlocked = useRef(false);
  /** The version whose automatic offer already appeared, so it appears once. */
  const autoShownFor = useRef<string | null>(null);

  useEffect(() => {
    if (bridge === undefined) return;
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
    if (bridge === undefined || state === null) return;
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
  }, [bridge, state]);

  const checkNow = useCallback(() => {
    if (bridge === undefined) return;
    void bridge.check().catch(() => {});
  }, [bridge]);

  const openFromButton = useCallback(() => {
    if (bridge === undefined) return;
    autoBlocked.current = false;
    setOpen(true);
    if (updateNeedsCheck(state)) checkNow();
  }, [bridge, checkNow, state]);

  const closeDialog = useCallback(() => {
    setOpen(false);
    autoBlocked.current = true;
    if (bridge !== undefined && state?.phase === "available") {
      void bridge.dismiss().catch(() => {});
    }
  }, [bridge, state]);

  const install = useCallback(() => {
    if (bridge === undefined) return;
    void bridge.downloadAndInstall().catch(() => {});
  }, [bridge]);

  const cancelDownload = useCallback(() => {
    if (bridge === undefined) return;
    void bridge.cancel().catch(() => {});
  }, [bridge]);

  const offer = useMemo(
    () => (state === null ? null : updateFooterButton(state)),
    [state],
  );
  const controller = useMemo<UpdateController | null>(
    () => (bridge === undefined ? null : { offer, open: openFromButton }),
    [bridge, offer, openFromButton],
  );
  const shown = state ?? initialUpdateState(appVersion());

  return (
    <UpdateControllerContext.Provider value={controller}>
      {children}
      {bridge !== undefined && (
        <UpdateDialog
          open={open}
          state={shown}
          onInstall={install}
          onRetryCheck={checkNow}
          onCancelDownload={cancelDownload}
          onClose={closeDialog}
        />
      )}
    </UpdateControllerContext.Provider>
  );
}

/**
 * The accented footer pill «Обновить программу».
 *
 * It exists only while a newer version is on offer; a plain browser and
 * `npm run dev` render nothing, keeping the server HTML and the first client
 * render identical. The button shows the offered version in a badge.
 */
export function UpdateFooterButton() {
  const controller = useContext(UpdateControllerContext);
  if (controller === null || controller.offer === null) return null;
  const offer = controller.offer;
  return (
    <button type="button" className="sidebar-update" onClick={controller.open}>
      Обновить программу
      {offer.badge !== null && <span className="sidebar-update-badge">{offer.badge}</span>}
    </button>
  );
}

/** The settings view's «Проверить обновление» button, shown only in the desktop app. */
export function UpdateCheckButton() {
  const controller = useContext(UpdateControllerContext);
  if (controller === null) return null;
  return (
    <button type="button" className="sidebar-check-update" onClick={controller.open}>
      Проверить обновление
    </button>
  );
}
