import { createDesktopDeviceSyncRepository } from "../adapters/desktop/device-sync";
import { createDesktopRepositories } from "../adapters/desktop/repositories";
import { createTestDatabase } from "./helpers/database";
import { runDeviceSyncContractTests } from "./helpers/device-sync-contract";

runDeviceSyncContractTests("desktop device sync", () => {
  const test = createTestDatabase();
  return {
    repos: createDesktopRepositories(test.db),
    deviceSync: createDesktopDeviceSyncRepository(test.db),
    close: () => test.close(),
  };
});
