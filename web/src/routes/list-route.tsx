import { ListScreen } from "@/app/_components/list-screen";
import { useRuntime } from "@/app/_ui/runtime";

import { parseListParams } from "../runtime";
import { ScreenError, LoadingScreen } from "../screens";
import { useLoaded } from "../use-loaded";

export function ListRoute() {
  const { searchParams } = useRuntime();
  const raw = searchParams.toString();
  const { data, failed, reload } = useLoaded(
    (api) => api.listPage(parseListParams(new URLSearchParams(raw))),
    [raw],
  );

  if (data !== undefined) return <ListScreen page={data.model} now={data.now} />;
  if (failed) return <ScreenError text="Не удалось загрузить список." onRetry={reload} />;
  return <LoadingScreen />;
}
