import { createSocket, type Socket } from "node:dgram";
import { afterEach, describe, expect, it } from "vitest";

import { DEVICE_SYNC_PROTOCOL } from "../core/domain/device-sync";
import {
  startDiscoveryResponder,
  type DiscoveryResponder,
} from "../electron/device-sync-discovery";

const responders: DiscoveryResponder[] = [];
const sockets: Socket[] = [];

afterEach(async () => {
  while (sockets.length > 0) {
    const socket = sockets.pop() as Socket;
    await new Promise<void>((resolve) => {
      try {
        socket.close(() => resolve());
      } catch {
        resolve();
      }
    });
  }
  while (responders.length > 0) await responders.pop()?.close();
});

function client(): Socket {
  const socket = createSocket("udp4");
  sockets.push(socket);
  return socket;
}

function ping(
  socket: Socket,
  payload: string,
  port: number,
): Promise<string | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      socket.removeListener("message", onMessage);
      resolve(null);
    }, 400);
    const onMessage = (message: Buffer): void => {
      clearTimeout(timer);
      socket.removeListener("message", onMessage);
      resolve(message.toString("utf8"));
    };
    socket.on("message", onMessage);
    socket.send(payload, port, "127.0.0.1");
  });
}

describe("device-sync discovery responder", () => {
  it("answers the ping with the HTTP port, name, protocol and device id", async () => {
    const responder = await startDiscoveryResponder({ port: 51823, name: "Мой ПК", id: "pc-1", udpPort: 47812 });
    responders.push(responder);
    const socket = client();
    const answer = await ping(socket, "bobrby-sync:ping", 47812);
    expect(answer).not.toBeNull();
    expect(answer?.startsWith("bobrby-sync:pong:")).toBe(true);
    const parsed = JSON.parse((answer as string).slice("bobrby-sync:pong:".length)) as Record<string, unknown>;
    expect(parsed).toEqual({
      port: 51823,
      name: "Мой ПК",
      protocol: DEVICE_SYNC_PROTOCOL,
      id: "pc-1",
    });
  });

  it("ignores a foreign packet", async () => {
    const responder = await startDiscoveryResponder({ port: 51824, name: "PC", udpPort: 47812 });
    responders.push(responder);
    const socket = client();
    expect(await ping(socket, "hello", 47812)).toBeNull();
  });

  it("stops answering after close", async () => {
    const responder = await startDiscoveryResponder({ port: 51825, name: "PC", udpPort: 47812 });
    await responder.close();
    responders.pop();
    const socket = client();
    expect(await ping(socket, "bobrby-sync:ping", 47812)).toBeNull();
  });
});
