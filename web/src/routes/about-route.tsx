import { useEffect } from "react";

import { AboutScreen } from "@/app/_components/about-screen";

export function AboutRoute() {
  useEffect(() => {
    const previous = document.title;
    document.title = "О программе — Вакансии Бобруйска";
    return () => {
      document.title = previous;
    };
  }, []);
  return <AboutScreen />;
}
