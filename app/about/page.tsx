import type { Metadata } from "next";

import { AboutScreen } from "@/app/_components/about-screen";

export const metadata: Metadata = {
  title: "О программе — Вакансии Бобруйска",
  description: "Что умеет программа «Вакансии Бобруйска» и как ей пользоваться",
};

export default function AboutPage() {
  return <AboutScreen />;
}
