import {
  isUuid,
  jsonResponse,
  originResponse,
  requireEventAccess,
  supabase
} from "../_shared/event-access.ts";

type GuestbookMessage = {
  id: string;
  author_name: string;
  author_relation: string;
  message_text: string;
  photo_path: string | null;
  created_at: string;
};

Deno.serve(async (request) => {
  const originResult = originResponse(request);
  if (originResult) return originResult;
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  let body: { event_id?: unknown; access_token?: unknown };
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: "Event access could not be verified." }, 401);
  }
  if (typeof body.event_id !== "string" || !isUuid(body.event_id) || typeof body.access_token !== "string") {
    return jsonResponse({ error: "Event access could not be verified." }, 401);
  }
  const eventId = body.event_id;
  const accessToken = body.access_token;

  try {
    const claims = await requireEventAccess(eventId, accessToken);
    if (!claims) return jsonResponse({ error: "Your event access has expired. Enter your guest code again." }, 401);

    const { data: event, error: eventError } = await supabase
      .from("guestbook_events")
      .select("id, honouree_name, headline, welcome_message, occasion, event_date, location, whatsapp_number, theme_preset, font_theme, custom_colors_enabled, custom_background_color, custom_surface_color, custom_text_color, custom_accent_color, poster_path")
      .eq("id", eventId)
      .eq("is_published", true)
      .maybeSingle();
    if (eventError) throw eventError;
    if (!event) return jsonResponse({ error: "This event is no longer available." }, 404);

    let posterUrl: string | null = null;
    if (event.poster_path) {
      const { data, error } = await supabase.storage
        .from("guestbook-photos")
        .createSignedUrl(event.poster_path, 15 * 60);
      if (error) throw error;
      if (!data) throw new Error("An event poster URL could not be created.");
      posterUrl = data.signedUrl;
    }

    const { data: messages, error: messagesError } = await supabase
      .from("guestbook_messages")
      .select("id, author_name, author_relation, message_text, photo_path, created_at")
      .eq("event_id", eventId)
      .order("created_at", { ascending: false })
      .limit(100);
    if (messagesError) throw messagesError;

    const notes = await Promise.all((messages || []).map(async (message: GuestbookMessage) => {
      if (!message.photo_path) return { ...message, photo_url: null };
      const { data, error } = await supabase.storage
        .from("guestbook-photos")
        .createSignedUrl(message.photo_path, 15 * 60);
      if (error) throw error;
      if (!data) throw new Error("A guestbook photo URL could not be created.");
      return { ...message, photo_url: data.signedUrl };
    }));

    const eventContent = {
      id: event.id,
      honouree_name: event.honouree_name,
      headline: event.headline,
      welcome_message: event.welcome_message,
      occasion: event.occasion,
      event_date: event.event_date,
      location: event.location,
      whatsapp_number: event.whatsapp_number,
      theme_preset: event.theme_preset,
      font_theme: event.font_theme,
      custom_colors_enabled: event.custom_colors_enabled,
      custom_background_color: event.custom_background_color,
      custom_surface_color: event.custom_surface_color,
      custom_text_color: event.custom_text_color,
      custom_accent_color: event.custom_accent_color
    };
    return jsonResponse({ event: eventContent, poster_url: posterUrl, messages: notes }, 200);
  } catch (error) {
    console.error("Could not load protected event content:", error);
    return jsonResponse({ error: "Event content is temporarily unavailable. Please try again later." }, 500);
  }
});
