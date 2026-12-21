import type { Metadata } from "next";

import { DeviceSyncScreen } from "@/app/_components/device-sync-screen";

export const metadata: Metadata = {
  title: "Синхронизация — Вакансии Бобруйска",
  description: "Обмен метками, заметками и тэгами между компьютером и телефоном по домашней сети",
};

export default function SyncPage() {
  return <DeviceSyncScreen />;
}
