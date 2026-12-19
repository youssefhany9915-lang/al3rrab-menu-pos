import { api } from "./api";

// ESC/POS drawer kick: ESC p 0 25 250 (pin 2). Sent over a serial port the
// till already granted (thermal printer / drawer on USB-serial). Browsers
// cannot open a physical drawer with no connected device: with no granted
// port this only logs the opening in the audit trail, and the drawer must
// be kicked by the printer driver (print receipt) or its own key.
const KICK = new Uint8Array([0x1b, 0x70, 0x00, 0x19, 0xfa]);

type SerialPortLike = {
  open: (opts: { baudRate: number }) => Promise<void>;
  close: () => Promise<void>;
  writable: WritableStream<Uint8Array> | null;
};

async function kickSerial(): Promise<boolean> {
  try {
    const serial = (navigator as unknown as {
      serial?: { getPorts: () => Promise<SerialPortLike[]> };
    }).serial;
    if (!serial) return false;
    const ports = await serial.getPorts();
    const port = ports[0];
    if (!port) return false;
    await port.open({ baudRate: 9600 });
    try {
      const writer = port.writable?.getWriter();
      if (!writer) return false;
      await writer.write(KICK);
      writer.releaseLock();
      return true;
    } finally {
      await port.close().catch(() => undefined);
    }
  } catch {
    return false;
  }
}

/** F12 / drawer button: kick the physical drawer if one is connected to
 *  this device, and always record the opening (who + why) in the audit log. */
export async function openCashDrawer(actor: string, reason: string): Promise<boolean> {
  const kicked = await kickSerial();
  api.openDrawer({ actor, reason }).catch(() => undefined);
  return kicked;
}
