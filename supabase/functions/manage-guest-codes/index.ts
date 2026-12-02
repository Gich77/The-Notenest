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

    let body: { action?: unknown; event_id?: unknown; count?: unknown; code_id?: unknown };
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
    const requestedCount = body.count;
    if (typeof requestedCount !== "number" || !Number.isInteger(requestedCount) || requestedCount < 1 || requestedCount > 250) {
      return jsonResponse({ error: "Generate between 1 and 250 guest codes at a time." }, 400);
    }

    const { count, error: countError } = await supabase
      .from("event_guest_codes")
      .select("id", { count: "exact", head: true })
      .eq("event_id", eventId);
    if (countError) throw countError;

    const firstNumber = (count || 0) + 1;
    const generated = await Promise.all(Array.from({ length: requestedCount }, async (_, index) => {
      const code = generateCode();
      return {
        code,
        label: `Guest ${String(firstNumber + index).padStart(3, "0")}`,
        code_hash: await hashGuestCode(code)
      };
    }));
    const rows = generated.map(({ label, code_hash }) => ({
      event_id: eventId,
      label,
      code_hash
    }));
    const { error: insertError } = await supabase.from("event_guest_codes").insert(rows);
    if (insertError) throw insertError;

    return jsonResponse({
      codes: generated.map(({ code, label }) => ({ code: `${code.slice(0, 5)}-${code.slice(5)}`, label }))
    }, 200);
  } catch (error) {
    console.error("Could not manage event guest codes:", error);
    return jsonResponse({ error: "Guest codes could not be managed. Please try again." }, 500);
  }
});
