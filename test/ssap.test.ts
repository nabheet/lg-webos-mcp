import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { type WebSocket, WebSocketServer } from "ws";
import { fetchTvImage, SsapClient } from "../src/ssap.ts";

describe("fetchTvImage", () => {
  it("rejects URLs that are not https on the paired TV host", async () => {
    await expect(fetchTvImage("http://192.0.2.10/x.jpg", "192.0.2.10")).rejects.toThrow(
      /not on the paired TV host/,
    );
    await expect(fetchTvImage("https://example.com/x.jpg", "192.0.2.10")).rejects.toThrow(
      /not on the paired TV host/,
    );
    await expect(fetchTvImage("not a url", "192.0.2.10")).rejects.toThrow(/Invalid screenshot URL/);
  });
});

interface FakeTvOptions {
  mode?: "pair" | "keyed" | "reject" | "standby";
  key?: string;
}

async function startFakeTv(options: FakeTvOptions = {}) {
  const wss = new WebSocketServer({ host: "127.0.0.1", port: 0 });
  await new Promise<void>((resolve) => wss.once("listening", () => resolve()));
  const { port } = wss.address() as AddressInfo;
  const mode = options.mode ?? "pair";
  const key = options.key ?? "tv-key-123";

  wss.on("connection", (socket: WebSocket) => {
    if (mode === "standby") {
      socket.close(1008, "Try Again Later (EWS)");
      return;
    }
    socket.on("message", (raw) => {
      const message = JSON.parse(raw.toString()) as Record<string, unknown>;
      const id = String(message.id ?? "");
      const payload = (message.payload ?? {}) as Record<string, unknown>;
      if (message.type === "register") {
        if (payload["client-key"] === key && mode !== "reject") {
          socket.send(JSON.stringify({ id, type: "registered", payload: { "client-key": key } }));
        } else if (mode === "reject") {
          socket.send(
            JSON.stringify({
              id,
              type: "error",
              error: "403 Pairing rejected: blacklisted certificate detected",
              payload: {},
            }),
          );
        } else {
          socket.send(JSON.stringify({ id, type: "response", payload: { pairingType: "PROMPT" } }));
          setTimeout(() => {
            socket.send(JSON.stringify({ id, type: "registered", payload: { "client-key": key } }));
          }, 20);
        }
        return;
      }
      if (message.type === "request") {
        const uri = String(message.uri ?? "");
        if (uri === "ssap://audio/getVolume") {
          socket.send(
            JSON.stringify({
              id,
              type: "response",
              payload: { volumeStatus: { volume: 12, muted: false } },
            }),
          );
        } else if (uri === "ssap://fail") {
          socket.send(JSON.stringify({ id, type: "error", error: "401 insufficient permissions" }));
        } else {
          socket.send(JSON.stringify({ id, type: "response", payload: { returnValue: true } }));
        }
      }
    });
  });

  return {
    port,
    key,
    close: () =>
      new Promise<void>((resolve) => {
        wss.close(() => resolve());
      }),
  };
}

function clientFor(port: number, key?: string, onKey?: (value: string) => void): SsapClient {
  return new SsapClient("127.0.0.1", key, {
    endpoints: [{ port, tls: false }],
    pairingTimeoutMs: 2000,
    requestTimeoutMs: 2000,
    onKey,
  });
}

describe("SsapClient", () => {
  it("pairs through the prompt flow and saves the client key", async () => {
    const tv = await startFakeTv({ mode: "pair" });
    let storedKey: string | undefined;
    const client = clientFor(tv.port, undefined, (value) => {
      storedKey = value;
    });
    try {
      await client.connect();
      expect(storedKey).toBe(tv.key);
      expect(client.key).toBe(tv.key);
      const status = await client.request("audio/getVolume");
      expect(status).toEqual({ volumeStatus: { volume: 12, muted: false } });
    } finally {
      client.close();
      await tv.close();
    }
  });

  it("connects with a saved key without a prompt", async () => {
    const tv = await startFakeTv({ mode: "keyed", key: "saved-key" });
    const client = clientFor(tv.port, "saved-key");
    try {
      await client.connect();
      const status = await client.request("ssap://audio/getVolume");
      expect(status.volumeStatus).toEqual({ volume: 12, muted: false });
    } finally {
      client.close();
      await tv.close();
    }
  });

  it("reports a rejected (blacklisted certificate) registration", async () => {
    const tv = await startFakeTv({ mode: "reject" });
    const client = clientFor(tv.port);
    try {
      await expect(client.connect()).rejects.toThrow(/403 Pairing rejected/);
    } finally {
      client.close();
      await tv.close();
    }
  });

  it("rejects requests on an error response", async () => {
    const tv = await startFakeTv({ mode: "keyed", key: "saved-key" });
    const client = clientFor(tv.port, "saved-key");
    try {
      await client.connect();
      await expect(client.request("fail")).rejects.toThrow(/401 insufficient permissions/);
    } finally {
      client.close();
      await tv.close();
    }
  });

  it("explains the standby close (1008 Try Again Later)", async () => {
    const tv = await startFakeTv({ mode: "standby" });
    const client = clientFor(tv.port);
    try {
      await expect(client.connect()).rejects.toThrow(/off or in standby/);
    } finally {
      client.close();
      await tv.close();
    }
  });
});
