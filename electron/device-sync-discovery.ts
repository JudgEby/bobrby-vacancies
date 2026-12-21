import { createSocket } from "node:dgram";

import { DEVICE_SYNC_PROTOCOL } from "../core/domain/device-sync";

const DISCOVERY_PORT = 47812;
const PING = "bobrby-sync:ping";
const PONG = "bobrby-sync:pong:";

export interface DiscoveryResponderOptions {
  /** The HTTP port the receiver listens on. */
  port: number;
  name: string;
  /** The desktop's device id, so a paired phone can refresh a changed address. */
  id?: string;
  protocol?: number;
  udpPort?: number;
  bind?: string;
}

export interface DiscoveryResponder {
  close(): Promise<void>;
}

/**
 * Answers the Android app's discovery ping on the home network while the sync
 * window is open: `bobrby-sync:ping` in, `bobrby-sync:pong:<json>` out with the
 * receiver's HTTP port, device name and protocol version.
 */
export async function startDiscoveryResponder(
  options: DiscoveryResponderOptions,
): Promise<DiscoveryResponder> {
  const socket = createSocket({ type: "udp4", reuseAddr: true });
  const pong = `${PONG}${JSON.stringify({
    port: options.port,
    name: options.name,
    protocol: options.protocol ?? DEVICE_SYNC_PROTOCOL,
    ...(options.id === undefined ? {} : { id: options.id }),
  })}`;
  let closed = false;

  socket.on("message", (message, sender) => {
    if (closed) return;
    if (message.toString("utf8") !== PING) return;
    socket.send(pong, sender.port, sender.address, () => {
      // Best-effort answer: a lost reply is retried by the next ping.
    });
  });

  await new Promise<void>((resolve, reject) => {
    const onError = (error: Error): void => reject(error);
    socket.once("error", onError);
    socket.bind(options.udpPort ?? DISCOVERY_PORT, options.bind ?? "0.0.0.0", () => {
      socket.removeListener("error", onError);
      resolve();
    });
  });

  return {
    close(): Promise<void> {
      closed = true;
      return new Promise((resolve) => {
        try {
          socket.close(() => resolve());
        } catch {
          resolve();
        }
      });
    },
  };
}
