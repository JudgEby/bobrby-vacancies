import { useParams } from "react-router";

import { DetailScreen } from "@/app/_components/detail-screen";
import { NotFoundScreen } from "@/app/_components/not-found-screen";
import { useRuntime } from "@/app/_ui/runtime";
import { detailBackHref } from "@/lib/search";

import { ScreenError, LoadingScreen } from "../screens";
import { loadedView, useLoaded } from "../use-loaded";

export function DetailRoute() {
  const { id } = useParams();
  const { searchParams } = useRuntime();
  const vacancyId = id ?? "";
  const loaded = useLoaded((api) => api.detailPage(vacancyId), [vacancyId]);
  const view = loadedView(loaded);

  if (view.kind === "error") {
    return <ScreenError text="Не удалось загрузить вакансию." onRetry={view.retry} />;
  }
  if (view.kind === "loading") return <LoadingScreen />;
  if (view.data === null) return <NotFoundScreen />;

  const raw = Object.fromEntries(searchParams.entries());
  return (
    <DetailScreen
      page={view.data.model}
      contacts={view.data.model.contacts}
      now={view.data.now}
      backHref={detailBackHref(raw)}
    />
  );
}
