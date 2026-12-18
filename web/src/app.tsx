import { useEffect, type ReactNode } from "react";
import { HashRouter, Route, Routes } from "react-router";

import { Sidebar } from "@/app/_components/sidebar";
import { scaleFactor, TEXT_SCALE_PROPERTY } from "@/lib/text-scale";

import { AboutRoute } from "./routes/about-route";
import { DetailRoute } from "./routes/detail-route";
import { ListRoute } from "./routes/list-route";
import { NotFoundRoute } from "./routes/not-found-route";
import { ViteRuntimeProvider } from "./runtime";
import { LoadingScreen, ScreenError } from "./screens";
import { useLoaded } from "./use-loaded";

/**
 * The shared frame: the sidebar loaded once per refresh, the saved text size
 * applied to the root element, and the routed screen beside it.
 */
function Frame({ children }: { children: ReactNode }) {
  const { data, failed, reload } = useLoaded((api) => api.sidebar(), []);

  useEffect(() => {
    if (data === undefined) return;
    document.documentElement.style.setProperty(
      TEXT_SCALE_PROPERTY,
      scaleFactor(data.model.textScalePercent),
    );
  }, [data]);

  if (data === undefined) {
    return failed ? (
      <ScreenError text="Не удалось загрузить данные." onRetry={reload} />
    ) : (
      <LoadingScreen />
    );
  }

  return (
    <div className="frame">
      <Sidebar
        total={data.model.total}
        sync={data.model.sync}
        textScalePercent={data.model.textScalePercent}
        serverNow={data.now.toISOString()}
        tags={data.model.tags}
      />
      <div className="frame-main">{children}</div>
    </div>
  );
}

export function App() {
  return (
    <HashRouter>
      <ViteRuntimeProvider>
        <Frame>
          <Routes>
            <Route path="/" element={<ListRoute />} />
            <Route path="/vacancy/:id" element={<DetailRoute />} />
            <Route path="/about" element={<AboutRoute />} />
            <Route path="*" element={<NotFoundRoute />} />
          </Routes>
        </Frame>
      </ViteRuntimeProvider>
    </HashRouter>
  );
}
