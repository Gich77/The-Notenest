import { jsonResponse, originResponse, supabase } from "../_shared/event-access.ts";

Deno.serve(async (request) => {
  const originResult = originResponse(request);
  if (originResult) return originResult;
  if (request.method !== "GET" && request.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  try {
    const { data, error } = await supabase
      .from("guestbook_events")
      .select("id, honouree_name, occasion, event_date")
      .eq("is_published", true)
      .order("event_date", { ascending: true });
    if (error) throw error;
    return jsonResponse({
      events: (data || []).map((event) => ({
        id: event.id,
        name: `${event.honouree_name} · ${event.occasion}`,
        date: event.event_date
      }))
    }, 200);
  } catch (error) {
    console.error("Could not list public events:", error);
    return jsonResponse({ error: "Events are temporarily unavailable. Please try again later." }, 500);
  }
});
