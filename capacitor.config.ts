import type { CapacitorConfig } from "@capacitor/cli";

/**
 * The Android shell: the static Vite build in `build/web` is copied into the
 * APK and served from `https://localhost`. The application id is fixed for
 * good: changing it makes a different app and loses the phone's data.
 */
const config: CapacitorConfig = {
  appId: "by.bobrby.vacancies",
  appName: "Вакансии Бобруйска",
  webDir: "build/web",
  server: {
    androidScheme: "https",
  },
};

export default config;
