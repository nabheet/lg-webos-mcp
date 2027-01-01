import { type ResolvedTv, resolveTv } from "./config.ts";
import { SsapClient } from "./ssap.ts";

export interface TvHandle {
  client: SsapClient;
  profile: ResolvedTv;
}

// Keeps one SSAP client per configured TV; clients connect lazily.
export class TvService {
  private clients = new Map<string, SsapClient>();

  get(tv?: string): TvHandle {
    const profile = resolveTv(tv);
    let client = this.clients.get(profile.name);
    if (!client || client.host !== profile.host || client.key !== profile.key) {
      client?.close();
      client = new SsapClient(profile.host, profile.key);
      this.clients.set(profile.name, client);
    }
    return { client, profile };
  }

  closeAll(): void {
    for (const client of this.clients.values()) {
      client.close();
    }
    this.clients.clear();
  }
}
