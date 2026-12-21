import { useEffect } from "react";

import { DeviceSyncScreen } from "@/app/_components/device-sync-screen";
import { useRuntime } from "@/app/_ui/runtime";

export function SyncRoute() {
  const { deviceSyncRole, guestSyncBridge } = useRuntime();
  useEffect(() => {
    const previous = document.title;
    document.title = "Синхронизация — Вакансии Бобруйска";
    return () => {
      document.title = previous;
    };
  }, []);
  return (
    <DeviceSyncScreen
      role={deviceSyncRole ?? "host"}
      guestBridge={guestSyncBridge}
    />
  );
}
