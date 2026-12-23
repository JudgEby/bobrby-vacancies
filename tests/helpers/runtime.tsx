import type { ReactNode } from "react";

import type { AppDataClient } from "../../app/_data/app-data";
import { httpAppDataClient } from "../../app/_data/http-client";
import {
  AppRuntimeProvider,
  defaultRuntime,
  type AppRuntime,
} from "../../app/_ui/runtime";

/** A full runtime with only the parts a test cares about overridden. */
export function makeRuntime(overrides: Partial<AppRuntime> = {}): AppRuntime {
  return { ...defaultRuntime, ...overrides };
}

export function withRuntime(ui: ReactNode, overrides: Partial<AppRuntime> = {}): ReactNode {
  return <AppRuntimeProvider value={makeRuntime(overrides)}>{ui}</AppRuntimeProvider>;
}

/** A client whose every method rejects unless the test supplies it. */
export function fakeClient(overrides: Partial<AppDataClient> = {}): AppDataClient {
  const fail = (name: string) => (): Promise<never> =>
    Promise.reject(new Error(`unexpected ${name} call`));
  return {
    sidebar: fail("sidebar"),
    listPage: fail("listPage"),
    detailPage: fail("detailPage"),
    listWindow: fail("listWindow"),
    syncStatus: fail("syncStatus"),
    startSync: fail("startSync"),
    setAutoSync: fail("setAutoSync"),
    setTextScale: fail("setTextScale"),
    setTheme: fail("setTheme"),
    applyState: fail("applyState"),
    undo: fail("undo"),
    tags: {
      list: fail("tags.list"),
      create: fail("tags.create"),
      update: fail("tags.update"),
      remove: fail("tags.remove"),
      attach: fail("tags.attach"),
      detach: fail("tags.detach"),
    },
    ...overrides,
  };
}

export { httpAppDataClient };
