import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

export const allowedOrigin = "https://gich77.github.io";
export const maxAccessTokenAgeSeconds = 12 * 60 * 60;

const supabaseUrl = Deno.env.get("SUPABASE_URL");
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
const codeSecret = Deno.env.get("EVENT_CODE_SECRET");
const tokenSecret = Deno.env.get("EVENT_ACCESS_TOKEN_SECRET");

if (!supabaseUrl || !serviceRoleKey || !codeSecret || !tokenSecret) {
  throw new Error("Supabase event access function secrets are not configured.");
}

export const supabase = createClient(supabaseUrl, serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false }
});

export function responseHeaders(origin: string) {
  return new Headers({
    "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Origin": origin,
    "Cache-Control": "no-store",
    "Content-Type": "application/json",
    "Vary": "Origin"
  });
}

export function jsonResponse(body: Record<string, unknown>, status: number, origin = allowedOrigin) {
  return new Response(JSON.stringify(body), { status, headers: responseHeaders(origin) });
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
}

export function originResponse(request: Request) {
  const origin = request.headers.get("origin");
  if (origin !== allowedOrigin) return new Response("Forbidden", { status: 403 });
  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: responseHeaders(origin) });
  }
  return null;
}

function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlDecode(value: string): Uint8Array {
  const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
  const binary = atob(base64 + "=".repeat((4 - base64.length % 4) % 4));
  return Uint8Array.from(binary, (character) => character.charCodeAt(0));
}

async function hmac(secret: string, value: string): Promise<CryptoKey> {
  return await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"]
  );
}

export async function hashGuestCode(code: string): Promise<string> {
  const key = await hmac(codeSecret, code);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(code));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export async function hashIp(ip: string): Promise<string> {
  const key = await hmac(serviceRoleKey, ip);
  const digest = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(ip));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export interface EventAccessClaims {
  event_id: string;
  guest_code_id: string;
  exp: number;
}

export async function issueEventAccessToken(
  eventId: string,
  guestCodeId: string
): Promise<{ token: string; expiresAt: number }> {
  const expiresAt = Math.floor(Date.now() / 1000) + maxAccessTokenAgeSeconds;
  const payload = base64UrlEncode(new TextEncoder().encode(JSON.stringify({
    event_id: eventId,
    guest_code_id: guestCodeId,
    exp: expiresAt
  } satisfies EventAccessClaims)));
  const key = await hmac(tokenSecret, payload);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return { token: `${payload}.${base64UrlEncode(new Uint8Array(signature))}`, expiresAt };
}

export async function requireEventAccess(
  eventId: string,
  token: string
): Promise<EventAccessClaims | null> {
  const [payload, signature, extra] = token.split(".");
  if (!payload || !signature || extra !== undefined) return null;

  let parsedClaims: unknown;
  try {
    parsedClaims = JSON.parse(new TextDecoder().decode(base64UrlDecode(payload)));
  } catch {
    return null;
  }
  if (typeof parsedClaims !== "object" || parsedClaims === null) return null;
  const claims = parsedClaims as EventAccessClaims;
  if (claims.event_id !== eventId
    || typeof claims.guest_code_id !== "string"
    || !isUuid(claims.guest_code_id)
    || !Number.isSafeInteger(claims.exp)
    || claims.exp <= Math.floor(Date.now() / 1000)) {
    return null;
  }

  let signatureBytes: Uint8Array;
  try {
    signatureBytes = base64UrlDecode(signature);
  } catch {
    return null;
  }
  const key = await hmac(tokenSecret, payload);
  let valid: boolean;
  try {
    valid = await crypto.subtle.verify(
      "HMAC",
      key,
      signatureBytes,
      new TextEncoder().encode(payload)
    );
  } catch {
    return null;
  }
  if (!valid) return null;

  const { data, error } = await supabase
    .from("event_guest_codes")
    .select("id")
    .eq("id", claims.guest_code_id)
    .eq("event_id", eventId)
    .is("revoked_at", null)
    .maybeSingle();
  if (error) throw error;
  return data ? claims : null;
}

export async function requireEventAdmin(request: Request): Promise<string | null> {
  const authorization = request.headers.get("authorization") || "";
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) return null;

  const { data: userData, error: userError } = await supabase.auth.getUser(match[1]);
  if (userError || !userData.user) return null;

  const { data, error } = await supabase
    .from("event_admins")
    .select("user_id")
    .eq("user_id", userData.user.id)
    .maybeSingle();
  if (error) throw error;
  return data ? userData.user.id : null;
}

export function getRequestIp(request: Request): string {
  return request.headers.get("cf-connecting-ip")
    || request.headers.get("x-real-ip")
    || request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    || "unknown";
}
