import https from "node:https";
import WebSocket from "ws";
import { buildRegisterMessage, REGISTER_ID } from "./manifest.ts";

export class SsapError extends Error {}

export interface Endpoint {
  port: number;
  tls: boolean;
}

export interface SsapOptions {
  endpoints?: Endpoint[];
  requestTimeoutMs?: number;
  pairingTimeoutMs?: number;
  onKey?: (key: string) => void;
}

interface Pending {
  resolve: (payload: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

interface RegisterWaiter {
  resolve: (payload: Record<string, unknown>) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
}

// TLS only: the stored client key is never sent over plaintext ws://.
const DEFAULT_ENDPOINTS: Endpoint[] = [{ port: 3001, tls: true }];

export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// IPv6 literals need brackets in a URL authority; comparisons strip them.
function urlHost(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

function bareHost(host: string): string {
  return host.replace(/^\[|\]$/g, "").toLowerCase();
}

function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new SsapError(`Timed out after ${ms} ms: ${label}`));
    }, ms);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error instanceof Error ? error : new Error(String(error)));
      },
    );
  });
}

export class SsapClient {
  readonly host: string;
  key?: string;
  private ws: WebSocket | null = null;
  private nextId = 1;
  private pending = new Map<string, Pending>();
  private registerWaiter: RegisterWaiter | null = null;
  private connecting: Promise<void> | null = null;
  private connectWaiters = 0;
  private closeError: SsapError | null = null;
  private readonly endpoints: Endpoint[];
  private readonly requestTimeoutMs: number;
  private readonly pairingTimeoutMs: number;
  private readonly onKey?: (key: string) => void;

  constructor(host: string, key?: string, options: SsapOptions = {}) {
    this.host = host;
    this.key = key;
    this.endpoints = options.endpoints ?? DEFAULT_ENDPOINTS;
    this.requestTimeoutMs = options.requestTimeoutMs ?? 10_000;
    this.pairingTimeoutMs = options.pairingTimeoutMs ?? 65_000;
    this.onKey = options.onKey;
  }

  async connect(): Promise<void> {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this.key) {
      return;
    }
    if (!this.connecting) {
      this.connecting = this.openAndRegister().finally(() => {
        this.connecting = null;
      });
    }
    await this.connecting;
  }

  close(): void {
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.close();
      } catch {
        // already closed
      }
    }
  }

  // Aborts an in-flight connect/registration (used when a caller's deadline expires).
  private cancelConnect(): void {
    this.finishRegister(new SsapError("Connection attempt cancelled"));
    this.resetSocket();
    if (this.ws) {
      this.ws = null;
    }
  }

  // Sends one SSAP request and resolves with the response payload.
  async request(
    uri: string,
    payload: Record<string, unknown> = {},
    timeoutMs?: number,
  ): Promise<Record<string, unknown>> {
    const timeout = timeoutMs ?? this.requestTimeoutMs;
    // One deadline covers connecting, registration and the request itself.
    const deadline = Date.now() + timeout;
    this.connectWaiters += 1;
    try {
      await withTimeout(this.connect(), timeout, `connect to the TV (${uri})`);
    } catch (error) {
      // Drop the socket only when no other request is still waiting on this connect.
      this.connectWaiters -= 1;
      if (this.connectWaiters === 0) {
        this.cancelConnect();
      }
      throw error;
    }
    this.connectWaiters -= 1;
    const remaining = Math.max(1, deadline - Date.now());
    const id = String(this.nextId);
    this.nextId += 1;
    const fullUri = uri.startsWith("ssap://") ? uri : `ssap://${uri}`;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new SsapError(`Request timed out after ${timeout} ms: ${uri}`));
      }, remaining);
      this.pending.set(id, { resolve, reject, timer });
      this.sendRaw({ id, type: "request", uri: fullUri, payload });
    });
  }

  // Remote key press through the pointer input socket.
  async pressButton(name: string, delayMs = 150): Promise<void> {
    if (!/^[A-Za-z0-9_]+$/.test(name)) {
      throw new SsapError(`Invalid key name: ${name}`);
    }
    const socket = await this.openPointerSocket();
    try {
      socket.send(`type:button\nname:${name}\n\n`);
      await sleep(delayMs);
    } finally {
      socket.close();
    }
  }

  // Relative pointer motion, click and scroll through the pointer input socket.
  async pointer(action: "move" | "click" | "scroll", dx = 0, dy = 0): Promise<void> {
    const socket = await this.openPointerSocket();
    try {
      if (action === "scroll") {
        socket.send(`type:scroll\ndx:${dx}\ndy:${dy}\n\n`);
        await sleep(150);
      } else {
        if (dx !== 0 || dy !== 0) {
          socket.send(`type:move\ndx:${dx}\ndy:${dy}\ndown:0\n\n`);
          await sleep(250);
        }
        if (action === "click") {
          socket.send("type:click\n\n");
          await sleep(150);
        }
      }
    } finally {
      socket.close();
    }
  }

  insertText(text: string, replace = false): Promise<Record<string, unknown>> {
    return this.request("com.webos.service.ime/insertText", { text, replace });
  }

  deleteCharacters(count = 1): Promise<Record<string, unknown>> {
    return this.request("com.webos.service.ime/deleteCharacters", { count });
  }

  enterKey(): Promise<Record<string, unknown>> {
    return this.request("com.webos.service.ime/sendEnterKey", {});
  }

  // Calls an internal luna:// service through the alerts API. The TV returns no
  // result payload for this path; the callback runs the luna call on the alert close.
  async luna(uri: string, params: Record<string, unknown> = {}): Promise<Record<string, unknown>> {
    const target = `luna://${uri.replace(/^luna:\/\//, "")}`;
    const created = await this.request("system.notifications/createAlert", {
      message: " ",
      buttons: [{ label: "", onClick: target, params }],
      onclose: { uri: target, params },
      onfail: { uri: target, params },
    });
    const alertId = created.alertId;
    if (!alertId) {
      throw new SsapError("TV did not return an alert id for the luna bridge call");
    }
    return this.request("system.notifications/closeAlert", { alertId });
  }

  private async openAndRegister(): Promise<void> {
    let lastError: Error | null = null;
    for (const endpoint of this.endpoints) {
      const scheme = endpoint.tls ? "wss" : "ws";
      const url = `${scheme}://${urlHost(this.host)}:${endpoint.port}`;
      try {
        await this.openSocket(url);
        await this.register();
        this.closeError = null;
        return;
      } catch (error) {
        lastError = new Error(errorMessage(error));
        this.resetSocket();
      }
    }
    throw lastError ?? new SsapError(`Unable to connect to TV at ${this.host}`);
  }

  private openSocket(url: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url, { rejectUnauthorized: false, handshakeTimeout: 5_000 });
      const cleanup = () => {
        ws.off("open", onOpen);
        ws.off("error", onError);
        ws.off("close", onClose);
      };
      const onOpen = () => {
        cleanup();
        resolve();
      };
      const onError = (error: Error) => {
        cleanup();
        reject(new SsapError(`Connection failed (${url}): ${error.message}`));
      };
      const onClose = (code: number, reason: Buffer) => {
        cleanup();
        reject(
          new SsapError(`Connection closed (${url}): ${describeClose(code, reason.toString())}`),
        );
      };
      ws.once("open", onOpen);
      ws.once("error", onError);
      ws.once("close", onClose);
      ws.on("message", (data) => this.handleMessage(data.toString()));
      ws.on("close", (code, reason) => this.handleClose(ws, code, reason.toString()));
      ws.on("error", () => {});
      this.ws = ws;
    });
  }

  private register(): Promise<Record<string, unknown>> {
    const message = buildRegisterMessage(this.key);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.registerWaiter = null;
        reject(
          new SsapError(
            "No pairing response from the TV in time. Accept the prompt on the TV and try again.",
          ),
        );
      }, this.pairingTimeoutMs);
      this.registerWaiter = {
        resolve: (payload) => {
          const newKey = String(payload["client-key"] ?? "");
          if (!newKey) {
            reject(new SsapError("TV did not return a client key"));
            return;
          }
          this.key = newKey;
          this.onKey?.(newKey);
          resolve(payload);
        },
        reject,
        timer,
      };
      const ws = this.ws;
      if (!ws || ws.readyState !== WebSocket.OPEN) {
        if (this.closeError) {
          this.finishRegister(this.closeError);
        }
        // Otherwise wait for the close event, which rejects this waiter.
        return;
      }
      ws.send(JSON.stringify(message));
    });
  }

  private handleMessage(text: string): void {
    let message: Record<string, unknown>;
    try {
      message = JSON.parse(text) as Record<string, unknown>;
    } catch {
      return;
    }
    const id = String(message.id ?? "");
    if (id === REGISTER_ID) {
      if (message.type === "registered") {
        this.finishRegister(null, (message.payload ?? {}) as Record<string, unknown>);
      } else if (message.type === "error") {
        this.finishRegister(new SsapError(String(message.error ?? "pairing rejected")));
      }
      // A "response" with pairingType PROMPT means the TV is waiting for the
      // user to accept the prompt; keep waiting for "registered".
      return;
    }
    const pending = this.pending.get(id);
    if (!pending) {
      return;
    }
    this.pending.delete(id);
    clearTimeout(pending.timer);
    if (message.type === "response") {
      pending.resolve((message.payload ?? {}) as Record<string, unknown>);
    } else {
      pending.reject(new SsapError(String(message.error ?? "request failed")));
    }
  }

  private finishRegister(error: Error | null, payload?: Record<string, unknown>): void {
    const waiter = this.registerWaiter;
    if (!waiter) {
      return;
    }
    this.registerWaiter = null;
    clearTimeout(waiter.timer);
    if (error) {
      waiter.reject(error);
    } else {
      waiter.resolve(payload ?? {});
    }
  }

  private handleClose(ws: WebSocket, code: number, reason: string): void {
    if (this.ws === ws) {
      this.ws = null;
    }
    const error = new SsapError(
      code === 1008 && /EWS/i.test(reason)
        ? "TV closed the connection: the TV is off or in standby (Try Again Later)."
        : `Connection closed (${describeClose(code, reason)}).`,
    );
    this.closeError = error;
    this.finishRegister(error);
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      pending.reject(error);
      this.pending.delete(id);
    }
  }

  private resetSocket(): void {
    const ws = this.ws;
    this.ws = null;
    if (ws) {
      try {
        ws.removeAllListeners();
        ws.terminate();
      } catch {
        // already gone
      }
    }
  }

  private sendRaw(message: unknown): void {
    const ws = this.ws;
    if (!ws || ws.readyState !== WebSocket.OPEN) {
      throw this.closeError ?? new SsapError("Not connected to the TV");
    }
    ws.send(JSON.stringify(message));
  }

  private async openPointerSocket(): Promise<WebSocket> {
    const res = await this.request("com.webos.service.networkinput/getPointerInputSocket");
    const raw = String(res.socketPath ?? "");
    if (!raw) {
      throw new SsapError("TV did not return a pointer socket path");
    }
    let parsed: URL;
    try {
      parsed = new URL(raw);
    } catch {
      throw new SsapError(`Invalid pointer socket path: ${raw}`);
    }
    if (parsed.protocol !== "wss:" || bareHost(parsed.hostname) !== bareHost(this.host)) {
      throw new SsapError(`Pointer socket is not on the paired TV host: ${raw}`);
    }
    const socket = new WebSocket(parsed.toString(), {
      rejectUnauthorized: false,
      handshakeTimeout: 5_000,
    });
    await new Promise<void>((resolve, reject) => {
      socket.once("open", () => resolve());
      socket.once("error", (error) =>
        reject(new SsapError(`Pointer socket failed: ${error.message}`)),
      );
    });
    socket.on("error", () => {});
    return socket;
  }
}

function describeClose(code: number, reason: string): string {
  if (code === 1008 && /EWS/i.test(reason)) {
    return "the TV is off or in standby (Try Again Later)";
  }
  return reason ? `${code} ${reason}` : String(code);
}

// Fetches the screenshot JPEG from the TV only: https, same host as the paired
// TV, and bounded size. The TV's self-signed certificate is accepted for it.
export function fetchTvImage(
  url: string,
  host: string,
  timeoutMs = 10_000,
  maxBytes = 5_000_000,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      reject(new SsapError(`Invalid screenshot URL: ${url}`));
      return;
    }
    if (parsed.protocol !== "https:" || bareHost(parsed.hostname) !== bareHost(host)) {
      reject(new SsapError(`Screenshot URL is not on the paired TV host (${host}): ${url}`));
      return;
    }
    const options: https.RequestOptions = { timeout: timeoutMs, rejectUnauthorized: false };
    const request = https.get(url, options, (response) => {
      if (response.statusCode !== 200) {
        response.resume();
        reject(new SsapError(`HTTP ${response.statusCode} for ${url}`));
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      response.on("data", (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          request.destroy(new SsapError(`Screenshot exceeds ${maxBytes} bytes`));
          return;
        }
        chunks.push(chunk);
      });
      response.on("end", () => resolve(Buffer.concat(chunks)));
      response.on("error", (error: Error) => reject(new SsapError(error.message)));
    });
    request.on("timeout", () => {
      request.destroy(new SsapError(`Timed out fetching ${url}`));
    });
    request.on("error", (error: Error) => reject(new SsapError(error.message)));
  });
}
