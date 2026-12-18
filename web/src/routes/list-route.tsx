import { ListScreen } from "@/app/_components/list-screen";
import { useRuntime } from "@/app/_ui/runtime";

import { hashSearch, parseListParams } from "../runtime";
import { ScreenError, LoadingScreen } from "../screens";
import { loadedView, useLoaded } from "../use-loaded";

export function ListRoute() {
  const { searchParams } = useRuntime();
  const raw = searchParams.toString();
  const loaded = useLoaded(
    (api) =>
      api.listPage(
        // The feed rewrites `?shown=` with replaceState, which the router does
        // not hear; reading the live hash keeps that depth on the next refresh.
        parseListParams(new URLSearchParams(hashSearch(window.location.hash))),
      ),
    [raw],
  );
  const view = loadedView(loaded);
  if (view.kind === "error") {
    return <ScreenError text="Не удалось загрузить список." onRetry={view.retry} />;
  }
  if (view.kind === "loading") return <LoadingScreen />;
  return <ListScreen page={view.data.model} now={view.data.now} />;
}
