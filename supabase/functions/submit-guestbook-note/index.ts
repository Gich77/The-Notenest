import {
  getRequestIp,
  hashIp,
  isUuid,
  jsonResponse,
  originResponse,
  requireEventAccess,
  supabase
} from "../_shared/event-access.ts";

const allowedHostname = "gich77.github.io";
const maxPhotoSize = 2 * 1024 * 1024;
const allowedPhotoTypes = new Map([
  ["image/jpeg", "jpg"],
  ["image/png", "png"],
  ["image/webp", "webp"],
  ["image/gif", "gif"]
]);

const turnstileSecret = Deno.env.get("TURNSTILE_SECRET_KEY");

function readText(form: FormData, key: string): string {
  const value = form.get(key);
  return typeof value === "string" ? value : "";
}

function isValidImage(type: string, bytes: Uint8Array): boolean {
  if (type === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (type === "image/png") {
    return bytes.length >= 8
      && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
      && bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a;
  }
  if (type === "image/gif") {
    const signature = new TextDecoder().decode(bytes.slice(0, 6));
    return signature === "GIF87a" || signature === "GIF89a";
  }
  if (type === "image/webp") {
    return bytes.length >= 12
      && new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF"
      && new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP";
  }
  return false;
}

Deno.serve(async (request) => {
  const originResult = originResponse(request);
  if (originResult) return originResult;
  if (request.method !== "POST") return jsonResponse({ error: "Method not allowed." }, 405);

  const declaredLength = Number(request.headers.get("content-length") || 0);
  if (declaredLength > maxPhotoSize + 64 * 1024) {
    return jsonResponse({ error: "Please choose an image smaller than 2 MB." }, 413);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return jsonResponse({ error: "The note could not be read. Please try again." }, 400);
  }

  if (readText(form, "company_website").trim()) {
    return jsonResponse({ ok: true }, 200);
  }

  const authorName = readText(form, "author_name").trim();
  const authorRelation = readText(form, "author_relation").trim();
  const messageText = readText(form, "message_text").trim();
  const visibility = readText(form, "visibility");
  const eventId = readText(form, "event_id");
  const accessToken = readText(form, "access_token");
  const formOpenedAt = Number(readText(form, "form_opened_at"));

  if (!isUuid(eventId) || !accessToken) {
    return jsonResponse({ error: "Enter the event guest code before sending a note." }, 401);
  }
  if (!Number.isSafeInteger(formOpenedAt) || formOpenedAt <= 0 || Date.now() - formOpenedAt < 2500) {
    return jsonResponse({ error: "Please wait a moment before submitting." }, 429);
  }
  if (visibility !== "public" && visibility !== "private") {
    return jsonResponse({ error: "Choose whether your note should be public or private." }, 400);
  }
  if (authorName.length < 1 || authorName.length > 50
    || authorRelation.length > 50
    || messageText.length < 1 || messageText.length > 600) {
    return jsonResponse({ error: "Please check the name and message lengths, then try again." }, 400);
  }
  const turnstileToken = readText(form, "cf-turnstile-response").trim();
  if (!turnstileToken) {
    return jsonResponse({ error: "Please complete the security check and try again." }, 400);
  }

  const photoValue = form.get("photo");
  if (photoValue !== null && !(photoValue instanceof File)) {
    return jsonResponse({ error: "The selected photo is invalid." }, 400);
  }
  const photo = photoValue instanceof File && photoValue.size > 0 ? photoValue : null;
  if (photo && (!allowedPhotoTypes.has(photo.type) || photo.size > maxPhotoSize)) {
    return jsonResponse({ error: "Choose a JPG, PNG, WebP, or GIF image smaller than 2 MB." }, 400);
  }
  if (visibility === "private" && photo) {
    return jsonResponse({ error: "Attach photos directly in WhatsApp for a private note." }, 400);
  }

  if (!turnstileSecret) {
    console.error("TURNSTILE_SECRET_KEY is not configured.");
    return jsonResponse({ error: "The security check is temporarily unavailable. Please try again later." }, 503);
  }

  const verificationForm = new FormData();
  verificationForm.set("secret", turnstileSecret);
  verificationForm.set("response", turnstileToken);

  let verification: { success?: unknown; hostname?: unknown; action?: unknown };
  try {
    const verificationResponse = await fetch(
      "https://challenges.cloudflare.com/turnstile/v0/siteverify",
      { method: "POST", body: verificationForm }
    );
    if (!verificationResponse.ok) {
      throw new Error("Turnstile returned HTTP " + verificationResponse.status + ".");
    }

    const result: unknown = await verificationResponse.json();
    if (typeof result !== "object" || result === null) {
      throw new Error("Turnstile returned an invalid response.");
    }
    verification = result as { success?: unknown; hostname?: unknown; action?: unknown };
  } catch (error) {
    console.error("Turnstile verification request failed:", error);
    return jsonResponse({ error: "The security check is temporarily unavailable. Please try again later." }, 503);
  }

  if (verification.success !== true
    || verification.hostname !== allowedHostname
    || verification.action !== "guestbook_submit") {
    return jsonResponse({ error: "Please complete the security check and try again." }, 400);
  }

  try {
    const claims = await requireEventAccess(eventId, accessToken);
    if (!claims) {
      return jsonResponse({ error: "Your event access has expired. Enter your guest code again." }, 401);
    }

    const { data: event, error: eventError } = await supabase
      .from("guestbook_events")
      .select("id, honouree_name, whatsapp_number")
      .eq("id", eventId)
      .eq("is_published", true)
      .maybeSingle();
    if (eventError) throw eventError;
    if (!event) return jsonResponse({ error: "The event is not open for notes yet." }, 409);

    const { data: allowed, error: rateLimitError } = await supabase.rpc(
      "consume_guestbook_rate_limit",
      { p_ip_hash: await hashIp(getRequestIp(request)) }
    );
    if (rateLimitError) throw rateLimitError;
    if (!allowed) return jsonResponse({ error: "Too many notes from this network. Please try again in a few minutes." }, 429);

    if (visibility === "private") {
      const configuredPhone = typeof event.whatsapp_number === "string" ? event.whatsapp_number.trim() : "";
      if (!/^[+\d\s().-]+$/.test(configuredPhone)) {
        return jsonResponse({ error: "The host has not configured a valid WhatsApp number yet." }, 409);
      }
      const phoneDigits = configuredPhone.replace(/\D/g, "");
      if (!/^\d{8,15}$/.test(phoneDigits)) {
        return jsonResponse({ error: "The host has not configured a valid WhatsApp number yet." }, 409);
      }

      const honoureeName = typeof event.honouree_name === "string" && event.honouree_name.trim()
        ? event.honouree_name.trim()
        : "the event host";
      const sender = authorRelation ? `${authorName} (${authorRelation})` : authorName;
      const message = `Private message for ${honoureeName}\nFrom: ${sender}\n\n${messageText}`;
      const whatsappUrl = new URL(`https://wa.me/${phoneDigits}`);
      whatsappUrl.searchParams.set("text", message);
      return jsonResponse({ ok: true, whatsapp_url: whatsappUrl.toString() }, 200);
    }

    let photoPath: string | null = null;
    if (photo) {
      const extension = allowedPhotoTypes.get(photo.type)!;
      const bytes = new Uint8Array(await photo.arrayBuffer());
      if (!isValidImage(photo.type, bytes)) {
        return jsonResponse({ error: "The selected file is not a valid image." }, 400);
      }

      photoPath = `guestbook/${eventId}/${crypto.randomUUID()}.${extension}`;
      const { error: uploadError } = await supabase.storage
        .from("guestbook-photos")
        .upload(photoPath, bytes, { contentType: photo.type, upsert: false });
      if (uploadError) throw uploadError;
    }

    const { error: insertError } = await supabase.from("guestbook_messages").insert({
      event_id: eventId,
      author_name: authorName,
      author_relation: authorRelation,
      message_text: messageText,
      photo_path: photoPath
    });
    if (insertError) {
      if (photoPath) {
        const { error: cleanupError } = await supabase.storage.from("guestbook-photos").remove([photoPath]);
        if (cleanupError) console.error("Could not remove orphaned guestbook photo:", cleanupError.message);
      }
      throw insertError;
    }

    return jsonResponse({ ok: true }, 200);
  } catch (error) {
    console.error("Could not save guestbook note:", error);
    return jsonResponse({ error: "Your note could not be saved. Please try again." }, 500);
  }
});
