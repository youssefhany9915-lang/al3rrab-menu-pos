// Google Wallet loyalty pass (Android) for AL3RRAB.
//
// Needs a Google Wallet API issuer account (Google Pay & Wallet Console)
// approved by Google for production, plus a Google Cloud service account
// added as developer on the issuer. Configure Worker secrets:
//   GW_ISSUER_ID              - numeric issuer id from the Wallet Console
//   GW_SERVICE_ACCOUNT_EMAIL  - service account email (…iam.gserviceaccount.com)
//   GW_PRIVATE_KEY            - service account private key PEM (PKCS8)
// Optional:
//   GW_CLASS_SUFFIX           - loyalty class suffix (default "al3rrab_loyalty")
//   GW_REVIEW_STATUS          - "UNDER_REVIEW" while in demo mode (default),
//                               "APPROVED" after Google approves publishing
// Until the secrets exist every function reports configured=false and the
// menu says so plainly — no fake "Add to Google Wallet" success.

const WALLET_API = "https://walletobjects.googleapis.com/walletobjects/v1";
const SAVE_URL = "https://pay.google.com/gp/v/save/";
const MENU_URL = "https://al3rrab.pages.dev/";

export interface GwConfig {
  issuerId: string;
  email: string;
  privateKeyPem: string;
  classId: string;
  reviewStatus: string;
}

export function gwConfig(env: any): GwConfig | null {
  const issuerId = String(env?.GW_ISSUER_ID ?? "").trim();
  const email = String(env?.GW_SERVICE_ACCOUNT_EMAIL ?? "").trim();
  const privateKeyPem = String(env?.GW_PRIVATE_KEY ?? "").trim();
  if (!issuerId || !email || !privateKeyPem) return null;
  const suffix = String(env?.GW_CLASS_SUFFIX ?? "al3rrab_loyalty").trim();
  return {
    issuerId,
    email,
    privateKeyPem,
    classId: `${issuerId}.${suffix}`,
    reviewStatus: String(env?.GW_REVIEW_STATUS ?? "UNDER_REVIEW").trim(),
  };
}

function b64url(data: Uint8Array | string): string {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  let bin = "";
  bytes.forEach((b) => (bin += String.fromCharCode(b)));
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function importKey(pem: string): Promise<CryptoKey> {
  const body = pem
    .replace(/-----BEGIN PRIVATE KEY-----/g, "")
    .replace(/-----END PRIVATE KEY-----/g, "")
    .replace(/\\n/g, "")
    .replace(/\s+/g, "");
  const raw = Uint8Array.from(atob(body), (c) => c.charCodeAt(0));
  return crypto.subtle.importKey(
    "pkcs8",
    raw,
    { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    false,
    ["sign"],
  );
}

async function signJwt(cfg: GwConfig, claims: Record<string, unknown>): Promise<string> {
  const header = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = b64url(JSON.stringify(claims));
  const key = await importKey(cfg.privateKeyPem);
  const sig = await crypto.subtle.sign(
    "RSASSA-PKCS1-v1_5",
    key,
    new TextEncoder().encode(`${header}.${payload}`),
  );
  return `${header}.${payload}.${b64url(new Uint8Array(sig))}`;
}

let tokenCache: { token: string; exp: number } | null = null;

async function accessToken(cfg: GwConfig): Promise<string> {
  if (tokenCache && tokenCache.exp > Date.now() + 60_000) return tokenCache.token;
  const now = Math.floor(Date.now() / 1000);
  const jwt = await signJwt(cfg, {
    iss: cfg.email,
    scope: "https://www.googleapis.com/auth/wallet_object.issuer",
    aud: "https://oauth2.googleapis.com/token",
    iat: now,
    exp: now + 3600,
  });
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: jwt,
    }),
  });
  const j: any = await res.json().catch(() => ({}));
  if (!res.ok || !j.access_token) {
    throw new Error(`Google Wallet auth failed (${res.status})`);
  }
  tokenCache = { token: j.access_token, exp: Date.now() + (j.expires_in ?? 3600) * 1000 };
  return j.access_token;
}

async function walletFetch(cfg: GwConfig, path: string, init: RequestInit = {}) {
  const token = await accessToken(cfg);
  return fetch(`${WALLET_API}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
      ...(init.headers ?? {}),
    },
  });
}

export function loyaltyClassBody(cfg: GwConfig, stampsNeeded: number, rewardText: string) {
  return {
    id: cfg.classId,
    issuerName: "AL3RRAB العرّاب",
    programName: "AL3RRAB Loyalty",
    programLogo: {
      sourceUri: { uri: `${MENU_URL}img/00.jpg` },
      contentDescription: { defaultValue: { language: "en", value: "AL3RRAB logo" } },
    },
    hexBackgroundColor: "#101a13",
    reviewStatus: cfg.reviewStatus,
    rewardsTier: "Loyalty",
    rewardsTierLabel: "العلامات · Stamps",
    textModulesData: [
      {
        header: `Buy ${stampsNeeded} Cups and get the ${stampsNeeded + 1} free`,
        body: `${rewardText} · 20% discount on your first order · al3rrab.eg`,
        id: "offer",
      },
    ],
    linksModuleData: {
      uris: [{ uri: MENU_URL, description: "المنيو والطلب · Menu & order", id: "menu" }],
    },
  };
}

export function loyaltyObjectBody(
  cfg: GwConfig,
  cust: { id: number; phone: string; name: string; loyaltyStamps: number },
  stampsNeeded: number,
  rewardText: string,
) {
  const ready = cust.loyaltyStamps >= stampsNeeded;
  return {
    id: `${cfg.issuerId}.cust_${cust.id}`,
    classId: cfg.classId,
    state: "ACTIVE",
    accountId: cust.phone,
    accountName: cust.name || cust.phone,
    loyaltyPoints: {
      label: "العلامات · Stamps",
      balance: { int: cust.loyaltyStamps },
    },
    secondaryLoyaltyPoints: {
      label: ready ? "المكافأة جاهزة 🎉" : `باقي ${stampsNeeded - cust.loyaltyStamps} على المكافأة`,
      balance: { string: `${Math.min(cust.loyaltyStamps, stampsNeeded)}/${stampsNeeded}` },
    },
    barcode: { type: "QR_CODE", value: cust.phone, alternateText: cust.phone },
    textModulesData: [
      {
        header: ready ? rewardText : `Buy ${stampsNeeded} Cups and get the ${stampsNeeded + 1} free`,
        body: "20% discount on your first order · al3rrab.eg",
        id: "offer",
      },
    ],
  };
}

/** Create the loyalty class if missing; ignore "already exists". */
export async function ensureLoyaltyClass(
  cfg: GwConfig,
  stampsNeeded: number,
  rewardText: string,
): Promise<void> {
  const res = await walletFetch(cfg, "/loyaltyClass", {
    method: "POST",
    body: JSON.stringify(loyaltyClassBody(cfg, stampsNeeded, rewardText)),
  });
  if (res.ok || res.status === 409) return;
  const text = await res.text().catch(() => "");
  throw new Error(`Google Wallet class failed (${res.status}) ${text.slice(0, 200)}`);
}

/** Create or update one customer's pass so stamps stay in sync. */
export async function upsertLoyaltyObject(
  cfg: GwConfig,
  cust: { id: number; phone: string; name: string; loyaltyStamps: number },
  stampsNeeded: number,
  rewardText: string,
): Promise<string> {
  await ensureLoyaltyClass(cfg, stampsNeeded, rewardText);
  const body = loyaltyObjectBody(cfg, cust, stampsNeeded, rewardText);
  const res = await walletFetch(cfg, "/loyaltyObject", {
    method: "POST",
    body: JSON.stringify(body),
  });
  if (res.ok) return body.id;
  if (res.status === 409) {
    const patch = await walletFetch(cfg, `/loyaltyObject/${encodeURIComponent(body.id)}`, {
      method: "PATCH",
      body: JSON.stringify(body),
    });
    if (patch.ok) return body.id;
    throw new Error(`Google Wallet update failed (${patch.status})`);
  }
  const text = await res.text().catch(() => "");
  throw new Error(`Google Wallet object failed (${res.status}) ${text.slice(0, 200)}`);
}

/** Signed "Add to Google Wallet" save link for an existing object. */
export async function saveLink(cfg: GwConfig, objectId: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  const jwt = await signJwt(cfg, {
    iss: cfg.email,
    aud: "google",
    typ: "savetowallet",
    iat: now,
    origins: [MENU_URL.replace(/\/$/, "")],
    payload: { loyaltyObjects: [{ id: objectId }] },
  });
  return SAVE_URL + jwt;
}
