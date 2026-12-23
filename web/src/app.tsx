import { useEffect, useRef, type ReactNode } from "react";
import { HashRouter, Route, Routes, useLocation, useNavigationType } from "react-router";

import { Sidebar } from "@/app/_components/sidebar";
import type { AppDataClient } from "@/app/_data/app-data";
import { useRuntime } from "@/app/_ui/runtime";
import type { AndroidActions } from "@/lib/android-actions";
import { scaleFactor, TEXT_SCALE_PROPERTY } from "@/lib/text-scale";
import { applyTheme, rememberTheme } from "@/lib/theme";

import { AboutRoute } from "./routes/about-route";
import { DetailRoute } from "./routes/detail-route";
import { ListRoute } from "./routes/list-route";
import { NotFoundRoute } from "./routes/not-found-route";
import { SyncRoute } from "./routes/sync-route";
import { ViteRuntimeProvider, connectResume } from "./runtime";
import { LoadingScreen, ScreenError } from "./screens";
import { scrollAddress, shouldResetScroll } from "./scroll";
import { loadedView, useLoaded } from "./use-loaded";

/** A forward navigation opens the new screen from the top; back/forward keeps its place. */
function ScrollToTop() {
  const location = useLocation();
  const navigationType = useNavigationType();
  const previousKey = useRef<string | null>(null);
  const currentAddress = useRef(scrollAddress(location.pathname, location.search));
  const positions = useRef(new Map<string, number>());

  useEffect(() => {
    const remember = (): void => {
      positions.current.set(currentAddress.current, window.scrollY);
    };
    window.addEventListener("scroll", remember, { passive: true });
    return () => window.removeEventListener("scroll", remember);
  }, []);

  useEffect(() => {
    const previous = previousKey.current;
    const nextAddress = scrollAddress(location.pathname, location.search);
    previousKey.current = location.key;
    currentAddress.current = nextAddress;
    if (previous === null) return;

    if (shouldResetScroll(previous, location.key, navigationType)) {
      // The scroll listener has already remembered the old screen's place;
      // reading window.scrollY here would see it clamped by the new short page.
      window.scrollTo(0, 0);
      return;
    }

    // A back/forward move lands on a fresh route whose data arrives a moment
    // later; keep asking for the remembered place until the page is tall
    // enough to hold it, bounded to about two seconds.
    const saved = positions.current.get(nextAddress) ?? 0;
    if (saved <= 0) return;
    let cancelled = false;
    let frames = 0;
    const attempt = (): void => {
      if (cancelled) return;
      window.scrollTo(0, saved);
      frames += 1;
      if (Math.abs(window.scrollY - saved) > 1 && frames < 120) requestAnimationFrame(attempt);
    };
    requestAnimationFrame(attempt);
    return () => {
      cancelled = true;
    };
  }, [location.key, location.pathname, location.search, navigationType]);

  return null;
}

/**
 * The shared frame: the sidebar loaded once per refresh, the saved text size
 * applied to the root element, and the routed screen beside it.
 */
function Frame({ children }: { children: ReactNode }) {
  const loaded = useLoaded((api) => api.sidebar(), []);
  const view = loadedView(loaded);
  const data = loaded.data;

  useEffect(() => {
    if (data === undefined) return;
    document.documentElement.style.setProperty(
      TEXT_SCALE_PROPERTY,
      scaleFactor(data.model.textScalePercent),
    );
    applyTheme(data.model.theme, document.documentElement);
    rememberTheme(data.model.theme);
  }, [data]);

  if (view.kind === "error") {
    return <ScreenError text="Не удалось загрузить данные." onRetry={view.retry} />;
  }
  if (view.kind === "loading") return <LoadingScreen />;

  return (
    <div className="frame">
      <Sidebar
        total={view.data.model.total}
        sync={view.data.model.sync}
        textScalePercent={view.data.model.textScalePercent}
        theme={view.data.model.theme}
        serverNow={view.data.now.toISOString()}
        tags={view.data.model.tags}
      />
      <div className="frame-main">{children}</div>
    </div>
  );
}

/** Re-reads the current screen and the sidebar when the app returns to the front. */
function ResumeRefresh({
  subscribeResume,
}: {
  subscribeResume?: (handler: () => void) => () => void;
}) {
  const { refresh } = useRuntime();
  useEffect(() => connectResume(subscribeResume, refresh), [subscribeResume, refresh]);
  return null;
}

export function App({
  client,
  subscribeResume,
  deviceSyncRole,
  guestSyncBridge,
  actions,
}: {
  client?: AppDataClient;
  subscribeResume?: (handler: () => void) => () => void;
  deviceSyncRole?: "host" | "guest";
  guestSyncBridge?: import("@/lib/device-sync-types").DeviceSyncGuestBridge | null;
  actions?: AndroidActions;
}) {
  return (
    <HashRouter>
      <ScrollToTop />
      <ViteRuntimeProvider
        client={client}
        deviceSyncRole={deviceSyncRole}
        guestSyncBridge={guestSyncBridge}
        actions={actions}
      >
        <ResumeRefresh subscribeResume={subscribeResume} />
        <Frame>
          <Routes>
            <Route path="/" element={<ListRoute />} />
            <Route path="/vacancy/:id" element={<DetailRoute />} />
            <Route path="/about" element={<AboutRoute />} />
            <Route path="/sync" element={<SyncRoute />} />
            <Route path="*" element={<NotFoundRoute />} />
          </Routes>
        </Frame>
      </ViteRuntimeProvider>
    </HashRouter>
  );
}
