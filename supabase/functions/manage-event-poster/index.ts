import {
  isUuid,
  jsonResponse,
  originResponse,
  requireEventAdmin,
  supabase
} from "../_shared/event-access.ts";

const bucket = "guestbook-photos";
const maxPosterBytes = 2 * 1024 * 1024;
const allowedTypes: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "image/gif": "gif"
};

Deno.serve(async (request) => {
  const originResult = originResponse(request);
  if (originResult) return originResult;
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  try {
    const adminId = await requireEventAdmin(request);
    if (!adminId) return jsonResponse({ error: "You are not authorized to manage event posters." }, 401);

    const isMultipart = request.headers.get("content-type")?.toLowerCase().includes("multipart/form-data") === true;
    const form = isMultipart ? await request.formData() : null;
    const body = form ? null : await request.json().catch(() => null);
    const action = form?.get("action") ?? body?.action;
    const eventId = form?.get("event_id") ?? body?.event_id;

    if (typeof action !== "string" || !["preview", "upload", "remove"].includes(action)
      || typeof eventId !== "string" || !isUuid(eventId)) {
      return jsonResponse({ error: "The poster request is invalid." }, 400);
    }

    const { data: event, error: eventError } = await supabase
      .from("guestbook_events")
      .select("id, poster_path")
      .eq("id", eventId)
      .maybeSingle();
    if (eventError) throw eventError;
    if (!event) return jsonResponse({ error: "The selected event could not be found." }, 404);
    if (event.poster_path && !event.poster_path.startsWith(`posters/${eventId}/`)) {
      throw new Error("The event poster path is invalid.");
    }

    if (action === "preview") {
      if (!event.poster_path) return jsonResponse({ poster_url: null }, 200);
      const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUrl(event.poster_path, 15 * 60);
      if (error) throw error;
      if (!data) throw new Error("A poster preview URL could not be created.");
      return jsonResponse({ poster_url: data.signedUrl }, 200);
    }

    if (action === "remove") {
      const { error: updateError } = await supabase
        .from("guestbook_events")
        .update({ poster_path: null })
        .eq("id", eventId);
      if (updateError) throw updateError;

      let warning = "";
      if (event.poster_path) {
        const { error: removeError } = await supabase.storage.from(bucket).remove([event.poster_path]);
        if (removeError) {
          console.error("Could not remove the unreferenced event poster:", removeError);
          warning = "The poster was detached from the event, but its private storage file could not be deleted.";
        }
      }
      return jsonResponse({ poster_url: null, warning }, 200);
    }

    const poster = form?.get("poster");
    if (!(poster instanceof File)) return jsonResponse({ error: "Choose an image poster to upload." }, 400);
    if (!allowedTypes[poster.type] || poster.size <= 0 || poster.size > maxPosterBytes) {
      return jsonResponse({ error: "Choose a JPG, PNG, WebP, or GIF image up to 2 MB." }, 400);
    }

    const posterPath = `posters/${eventId}/${crypto.randomUUID()}.${allowedTypes[poster.type]}`;
    const { error: uploadError } = await supabase.storage
      .from(bucket)
      .upload(posterPath, poster, {
        cacheControl: "3600",
        contentType: poster.type,
        upsert: false
      });
    if (uploadError) throw uploadError;

    const { data: signedUrl, error: signedUrlError } = await supabase.storage
      .from(bucket)
      .createSignedUrl(posterPath, 15 * 60);
    if (signedUrlError || !signedUrl) {
      const { error: cleanupError } = await supabase.storage.from(bucket).remove([posterPath]);
      if (cleanupError) console.error("Could not clean up an unreferenced event poster:", cleanupError);
      if (signedUrlError) throw signedUrlError;
      throw new Error("A poster preview URL could not be created.");
    }

    const { data: updatedEvent, error: updateError } = await supabase
      .from("guestbook_events")
      .update({ poster_path: posterPath })
      .eq("id", eventId)
      .select("id")
      .maybeSingle();
    if (updateError || !updatedEvent) {
      const { error: cleanupError } = await supabase.storage.from(bucket).remove([posterPath]);
      if (cleanupError) console.error("Could not clean up an unreferenced event poster:", cleanupError);
      if (updateError) throw updateError;
      throw new Error("The selected event could not be updated with this poster.");
    }

    let warning = "";
    if (event.poster_path) {
      const { error: removeError } = await supabase.storage.from(bucket).remove([event.poster_path]);
      if (removeError) {
        console.error("Could not remove the replaced event poster:", removeError);
        warning = "The new poster is active, but the previous private storage file could not be deleted.";
      }
    }
    return jsonResponse({ poster_path: posterPath, poster_url: signedUrl.signedUrl, warning }, 200);
  } catch (error) {
    console.error("Could not manage event poster:", error);
    return jsonResponse({ error: "The poster could not be managed. Please try again later." }, 500);
  }
});
