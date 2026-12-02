import {
  getRequestIp,
  hashGuestCode,
  hashIp,
  isUuid,
  issueEventAccessToken,
  jsonResponse,
  originResponse,
  supabase
} from "../_shared/event-access.ts";

Deno.serve(async (request) => {
  const originResult = originResponse(request);
  if (originResult) return originResult;
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  let body: { event_id?: unknown; code?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Enter the guest code and try again." }, 400);
  }
  if (typeof body.event_id !== "string" || !isUuid(body.event_id) || typeof body.code !== "string") {
    return jsonResponse({ error: "Enter the guest code and try again." }, 400);
  }
  const eventId = body.event_id;
  const code = body.code;

  try {
    const { data: event, error: eventError } = await supabase
      .from("guestbook_events")
      .select("id")
      .eq("id", eventId)
      .eq("is_published", true)
      .maybeSingle();
    if (eventError) throw eventError;
    if (!event) return jsonResponse({ error: "That guest code is not valid for this event." }, 401);

    const { data: allowed, error: rateLimitError } = await supabase.rpc(
      "consume_event_access_attempt",
      {
        p_event_id: eventId,
        p_ip_hash: await hashIp(getRequestIp(request))
      }
    );
    if (rateLimitError) throw rateLimitError;
    if (!allowed) {
      return jsonResponse({ error: "Too many code attempts. Please wait a few minutes and try again." }, 429);
    }

    const normalizedCode = code.toUpperCase().replace(/[\s-]/g, "");
    if (!/^[A-HJ-NP-Z2-9]{10}$/.test(normalizedCode)) {
      return jsonResponse({ error: "That guest code is not valid for this event." }, 401);
    }

    const { data: guestCode, error: codeError } = await supabase
      .from("event_guest_codes")
      .select("id")
      .eq("event_id", eventId)
      .eq("code_hash", await hashGuestCode(normalizedCode))
      .is("revoked_at", null)
      .maybeSingle();
    if (codeError) throw codeError;
    if (!guestCode) return jsonResponse({ error: "That guest code is not valid for this event." }, 401);

    const access = await issueEventAccessToken(eventId, guestCode.id);
    return jsonResponse({ access_token: access.token, expires_at: access.expiresAt }, 200);
  } catch (error) {
    console.error("Could not verify event guest code:", error);
    return jsonResponse({ error: "Event access is temporarily unavailable. Please try again later." }, 500);
  }
});
