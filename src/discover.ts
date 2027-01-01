import dgram from "node:dgram";

export interface DiscoveredTv {
  host: string;
  server?: string;
}

// Only LG webOS answers are kept: the TV's SERVER header names WebOS, while
// other UPnP MediaRenderer devices on the LAN (for example AirPlay receivers)
// answer the same M-SEARCH and must not be reported as TVs.
const SEARCH_TARGETS = ["urn:lge-com:service:webos-second-screen:1"];

// SSDP M-SEARCH on the local network. Only answers that mention a webOS second
// screen or a MediaRenderer are kept; other UPnP devices on the LAN are ignored.
export function discoverTvs(timeoutMs = 2500): Promise<DiscoveredTv[]> {
  return new Promise((resolve) => {
    const socket = dgram.createSocket({ type: "udp4", reuseAddr: true });
    const found = new Map<string, DiscoveredTv>();
    let settled = false;
    const finish = () => {
      if (settled) {
        return;
      }
      settled = true;
      try {
        socket.close();
      } catch {
        // already closed
      }
      resolve([...found.values()]);
    };
    socket.on("message", (buffer, rinfo) => {
      const text = buffer.toString("utf8");
      if (!/webos/i.test(text)) {
        return;
      }
      const server = /^SERVER:\s*(.+)$/im.exec(text)?.[1]?.trim();
      found.set(rinfo.address, { host: rinfo.address, server });
    });
    socket.on("error", finish);
    socket.bind(0, () => {
      for (const searchTarget of SEARCH_TARGETS) {
        const message = Buffer.from(
          [
            "M-SEARCH * HTTP/1.1",
            "HOST: 239.255.255.250:1900",
            'MAN: "ssdp:discover"',
            "MX: 1",
            `ST: ${searchTarget}`,
            "",
            "",
          ].join("\r\n"),
        );
        socket.send(message, 1900, "239.255.255.250", () => {});
      }
      setTimeout(finish, timeoutMs);
    });
  });
}
