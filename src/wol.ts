import dgram from "node:dgram";

export function magicPacket(mac: string): Buffer {
  if (!/^([0-9a-f]{2}[:-]){5}[0-9a-f]{2}$/i.test(mac)) {
    throw new Error(`Invalid MAC address: ${mac}`);
  }
  const bytes = mac.split(/[:-]/).map((part) => Number.parseInt(part, 16));
  const packet = Buffer.alloc(102, 0xff);
  const macBuffer = Buffer.from(bytes);
  for (let index = 0; index < 16; index += 1) {
    macBuffer.copy(packet, 6 + index * 6);
  }
  return packet;
}

export interface WakeResult {
  sent: boolean;
  targets: string[];
}

export async function wakeOnLan(mac: string, host?: string): Promise<WakeResult> {
  const packet = magicPacket(mac);
  const targets = ["255.255.255.255", host].filter((value): value is string => Boolean(value));
  const socket = dgram.createSocket("udp4");
  try {
    await new Promise<void>((resolve, reject) => {
      socket.once("error", reject);
      socket.bind(0, () => resolve());
    });
    for (const target of targets) {
      for (const port of [9, 7]) {
        await new Promise<void>((resolve) => {
          socket.send(packet, port, target, () => resolve());
        });
      }
    }
  } finally {
    socket.close();
  }
  return { sent: true, targets };
}
