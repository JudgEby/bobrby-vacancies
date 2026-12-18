import { useParams } from "react-router";

import { DetailScreen } from "@/app/_components/detail-screen";
import { NotFoundScreen } from "@/app/_components/not-found-screen";
import { useRuntime } from "@/app/_ui/runtime";
import { detailBackHref } from "@/lib/search";

import { ScreenError, LoadingScreen } from "../screens";
import { useLoaded } from "../use-loaded";

export function DetailRoute() {
  const { id } = useParams();
  const { searchParams } = useRuntime();
  const vacancyId = id ?? "";
  const { data, failed, reload } = useLoaded((api) => api.detailPage(vacancyId), [vacancyId]);

  if (data === undefined) {
    return failed ? (
      <ScreenError text="Не удалось загрузить вакансию." onRetry={reload} />
    ) : (
      <LoadingScreen />
    );
  }
  if (data === null) return <NotFoundScreen />;

  const raw = Object.fromEntries(searchParams.entries());
  return (
    <DetailScreen
      page={data.model}
      contacts={data.model.contacts}
      now={data.now}
      backHref={detailBackHref(raw)}
    />
  );
}
