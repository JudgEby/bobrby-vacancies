import type { AppDataClient } from "../../app/_data/app-data";
import type { Repositories } from "../../core/ports/repositories";
import { createInProcessAppDataClient } from "../shared/app-client";
import type { SyncController } from "./sync-controller";

export interface CapacitorClientDeps {
  repos: Repositories;
  controller: SyncController;
  now?: () => Date;
}

/**
 * The in-process Android implementation of `AppDataClient`: every screen read
 * and every action goes straight to the shared use cases over the same
 * `Repositories` the desktop server uses, with no HTTP and no Next server.
 */
export function createCapacitorAppDataClient(deps: CapacitorClientDeps): AppDataClient {
  return createInProcessAppDataClient({
    repos: deps.repos,
    startSync: () => deps.controller.start(),
    now: deps.now,
  });
}
