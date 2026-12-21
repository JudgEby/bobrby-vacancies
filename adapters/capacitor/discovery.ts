import { registerPlugin } from "@capacitor/core";

import type { DiscoveredComputer } from "../../lib/device-sync-types";

/** The native discovery plugin surface (`BobrbyDiscoveryPlugin.java`). */
export interface BobrbyDiscoveryPluginShape {
  discover(options: { timeoutMs?: number }): Promise<{ computers: DiscoveredComputer[] }>;
}

export const BobrbyDiscovery = registerPlugin<BobrbyDiscoveryPluginShape>("BobrbyDiscovery");

/** Broadcasts for desktop receivers on the home Wi-Fi and returns their answers. */
export function createNativeDiscovery(
  plugin: BobrbyDiscoveryPluginShape = BobrbyDiscovery,
): () => Promise<DiscoveredComputer[]> {
  return async () => {
    const answer = await plugin.discover({ timeoutMs: 2000 });
    return answer.computers.filter(
      (computer) =>
        typeof computer.address === "string" &&
        typeof computer.port === "number" &&
        typeof computer.name === "string",
    );
  };
}
