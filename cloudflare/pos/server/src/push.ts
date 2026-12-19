// Free Web Push (RFC 8030 + RFC 8291 aes128gcm + RFC 8292 VAPID) using
// only WebCrypto — no paid provider, no external service. The VAPID keypair
// is generated once and kept in D1 (push_settings), or overridden by Worker
// secrets VAPID_PUBLIC_KEY / VAPID_PRIVATE_JWK if they are ever set.

import { eq, inArray } from "drizzle-orm";
import * as schema from "./schema";

type Ctx = { db: <T>() => any; env?: any };

export type PushPayload = {
  title: string;
  body: string;
  url?: string;
  tag?: string;
};

const enc = new TextEncoder();

export function b64urlEncode(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function b64urlDecode(str: string): Uint8Array {
  const pad = "=".repeat((4 - (str.length % 4)) % 4);
  const b64 = (str + pad).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const len = parts.reduce((n, p) => n + p.length, 0);
  const out = new Uint8Array(len);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

type VapidKeys = { publicKey: string; privateJwk: JsonWebKey };

export async function vapidKeys(ctx: Ctx): Promise<VapidKeys> {
  if (ctx.env?.VAPID_PUBLIC_KEY && ctx.env?.VAPID_PRIVATE_JWK) {
    return {
      publicKey: ctx.env.VAPID_PUBLIC_KEY,
      privateJwk: JSON.parse(ctx.env.VAPID_PRIVATE_JWK),
    };
  }
  const db = ctx.db<typeof schema>();
  const [row] = await db
    .select()
    .from(schema.pushSettings)
    .where(eq(schema.pushSettings.id, 1));
  if (row) return { publicKey: row.vapidPublic, privateJwk: JSON.parse(row.vapidPrivateJwk) };

  const pair = await crypto.subtle.generateKey(
    { name: "ECDSA", namedCurve: "P-256" },
    true,
    ["sign", "verify"],
  );
  const rawPub = new Uint8Array(await crypto.subtle.exportKey("raw", pair.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const publicKey = b64urlEncode(rawPub);
  await db
    .insert(schema.pushSettings)
    .values({ id: 1, vapidPublic: publicKey, vapidPrivateJwk: JSON.stringify(jwk) })
    .onConflictDoNothing();
  // Re-read: a concurrent first request may have won the insert.
  const [saved] = await db
    .select()
    .from(schema.pushSettings)
    .where(eq(schema.pushSettings.id, 1));
  if (saved) return { publicKey: saved.vapidPublic, privateJwk: JSON.parse(saved.vapidPrivateJwk) };
  return { publicKey, privateJwk: jwk };
}

async function vapidJwt(endpoint: string, keys: VapidKeys): Promise<string> {
  const aud = new URL(endpoint).origin;
  const header = b64urlEncode(enc.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const claims = b64urlEncode(
    enc.encode(
      JSON.stringify({
        aud,
        exp: Math.floor(Date.now() / 1000) + 12 * 60 * 60,
        sub: "mailto:al3rrab.eg@gmail.com",
      }),
    ),
  );
  const unsigned = `${header}.${claims}`;
  const key = await crypto.subtle.importKey(
    "jwk",
    keys.privateJwk,
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"],
  );
  const sig = new Uint8Array(
    await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, enc.encode(unsigned)),
  );
  return `${unsigned}.${b64urlEncode(sig)}`;
}

async function hkdf(
  salt: Uint8Array,
  ikm: Uint8Array,
  info: Uint8Array,
  length: number,
): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", ikm as BufferSource, "HKDF", false, [
    "deriveBits",
  ]);
  const bits = await crypto.subtle.deriveBits(
    { name: "HKDF", hash: "SHA-256", salt: salt as BufferSource, info: info as BufferSource },
    key,
    length * 8,
  );
  return new Uint8Array(bits);
}

/** RFC 8291 aes128gcm payload encryption for one subscription. */
export async function encryptPayload(
  p256dhB64: string,
  authB64: string,
  plaintext: string,
): Promise<Uint8Array> {
  const uaPublic = b64urlDecode(p256dhB64);
  const authSecret = b64urlDecode(authB64);
  const asPair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    true,
    ["deriveBits"],
  );
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", asPair.publicKey));
  const uaKey = await crypto.subtle.importKey(
    "raw",
    uaPublic as BufferSource,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const secret = new Uint8Array(
    await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, asPair.privateKey, 256),
  );
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const ikm = await hkdf(
    authSecret,
    secret,
    concat(enc.encode("WebPush: info\0"), uaPublic, asPublic),
    32,
  );
  const cek = await hkdf(salt, ikm, enc.encode("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, ikm, enc.encode("Content-Encoding: nonce\0"), 12);
  const aesKey = await crypto.subtle.importKey("raw", cek as BufferSource, "AES-GCM", false, [
    "encrypt",
  ]);
  const padded = concat(enc.encode(plaintext), new Uint8Array([2]));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: "AES-GCM", iv: nonce as BufferSource },
      aesKey,
      padded as BufferSource,
    ),
  );
  const rs = new Uint8Array(4);
  new DataView(rs.buffer).setUint32(0, 4096);
  return concat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

type SubRow = typeof schema.pushSubscriptions.$inferSelect;

/** Send one payload to many subscriptions. Dead endpoints (404/410) are
 *  deleted. Never throws: returns counts. */
export async function sendPushToSubs(
  ctx: Ctx,
  subs: SubRow[],
  payload: PushPayload,
  urgency: "high" | "normal" = "normal",
): Promise<{ sent: number; failed: number; removed: number }> {
  let sent = 0;
  let failed = 0;
  const dead: number[] = [];
  if (subs.length === 0) return { sent, failed, removed: 0 };
  const keys = await vapidKeys(ctx);
  const bodyText = JSON.stringify(payload);
  await Promise.all(
    subs.map(async (sub) => {
      try {
        const jwt = await vapidJwt(sub.endpoint, keys);
        const encrypted = await encryptPayload(sub.p256dh, sub.auth, bodyText);
        const res = await fetch(sub.endpoint, {
          method: "POST",
          headers: {
            authorization: `vapid t=${jwt}, k=${keys.publicKey}`,
            "content-encoding": "aes128gcm",
            "content-type": "application/octet-stream",
            ttl: "86400",
            urgency,
          },
          body: encrypted as BodyInit,
        });
        if (res.status === 404 || res.status === 410) {
          dead.push(sub.id);
          failed++;
        } else if (res.ok || res.status === 201) {
          sent++;
        } else {
          failed++;
        }
      } catch {
        failed++;
      }
    }),
  );
  if (dead.length > 0) {
    try {
      const db = ctx.db<typeof schema>();
      await db
        .delete(schema.pushSubscriptions)
        .where(inArray(schema.pushSubscriptions.id, dead));
    } catch {
      /* cleanup is best-effort */
    }
  }
  return { sent, failed, removed: dead.length };
}
