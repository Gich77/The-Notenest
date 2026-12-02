import {
  hashGuestCode,
  isUuid,
  jsonResponse,
  originResponse,
  requireEventAdmin,
  supabase
} from "../_shared/event-access.ts";

const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

function generateCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(10));
  return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
}

Deno.serve(async (request) => {
  const originResult = originResponse(request);
  if (originResult) return originResult;
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  try {
    const adminId = await requireEventAdmin(request);
    if (!adminId) return jsonResponse({ error: "Host sign-in is required." }, 401);

    let body: { action?: unknown; event_id?: unknown; code_id?: unknown };
    try {
      body = await request.json();
    } catch {
      return jsonResponse({ error: "The code request could not be read." }, 400);
    }
    if (typeof body.event_id !== "string" || !isUuid(body.event_id)) {
      return jsonResponse({ error: "Choose an event before managing guest codes." }, 400);
    }
    const eventId = body.event_id;

    const { data: event, error: eventError } = await supabase
      .from("guestbook_events")
      .select("id")
      .eq("id", eventId)
      .maybeSingle();
    if (eventError) throw eventError;
    if (!event) return jsonResponse({ error: "That event could not be found." }, 404);

    if (body.action === "list") {
      const { data, error } = await supabase
        .from("event_guest_codes")
        .select("id, label, created_at, revoked_at")
        .eq("event_id", eventId)
        .order("created_at", { ascending: false })
        .limit(500);
      if (error) throw error;
      return jsonResponse({ codes: data || [] }, 200);
    }

    if (body.action === "revoke") {
      if (typeof body.code_id !== "string" || !isUuid(body.code_id)) {
        return jsonResponse({ error: "Choose a guest code to revoke." }, 400);
      }
      const codeId = body.code_id;
      const { data, error } = await supabase
        .from("event_guest_codes")
        .update({ revoked_at: new Date().toISOString() })
        .eq("id", codeId)
        .eq("event_id", eventId)
        .is("revoked_at", null)
        .select("id")
        .maybeSingle();
      if (error) throw error;
      if (!data) return jsonResponse({ error: "That guest code is already revoked or was not found." }, 404);
      return jsonResponse({ ok: true }, 200);
    }

    if (body.action !== "generate") {
      return jsonResponse({ error: "Choose a supported guest-code action." }, 400);
    }
    const code = generateCode();
    const { data: codeId, error: rotateError } = await supabase.rpc("rotate_event_guest_code", {
      p_event_id: eventId,
      p_code_hash: await hashGuestCode(code)
    });
    if (rotateError) throw rotateError;
    if (typeof codeId !== "string") throw new Error("The shared event code was not saved.");

    return jsonResponse({
      codes: [{ code: `${code.slice(0, 5)}-${code.slice(5)}`, label: "Shared event code" }]
    }, 200);
  } catch (error) {
    console.error("Could not manage event guest codes:", error);
    return jsonResponse({ error: "Guest codes could not be managed. Please try again." }, 500);
  }
});
