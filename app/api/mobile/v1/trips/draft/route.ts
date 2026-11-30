import { createMobileTripDraft } from "../../../../../../lib/easyt/mobile/trip-draft.ts";
import { projectMobileTransport } from "../../../../../../lib/easyt/mobile/transport.ts";

const maxBodyBytes = 24_000;
const headers = { "Cache-Control": "private, no-store" };

export async function POST(request: Request): Promise<Response> {
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json") {
    return Response.json({ error: "Expected a JSON request." }, { status: 415, headers });
  }
  if (Number(request.headers.get("content-length")) > maxBodyBytes) {
    return Response.json({ error: "The draft is too large." }, { status: 413, headers });
  }
  // Bound actual bytes too, including requests without Content-Length.
  const stream = request.body?.getReader();
  if (!stream) return Response.json({ error: "Enter your stops, dates and travellers." }, { status: 400, headers });
  let bytes = 0, json = "";
  const utf8 = new TextDecoder("utf-8", { fatal: true });
  try {
    for (;;) {
      const next = await stream.read();
      if (next.done) break;
      bytes += next.value.byteLength;
      if (bytes > maxBodyBytes) {
        await stream.cancel().catch(() => {});
        return Response.json({ error: "The draft is too large." }, { status: 413, headers });
      }
      json += utf8.decode(next.value, { stream: true });
    }
    json += utf8.decode();
    const trip = createMobileTripDraft(JSON.parse(json) as unknown);
    if (trip) return Response.json({ trip, transport: projectMobileTransport(trip) }, { status: 200, headers });
  } catch {
    // Invalid JSON, UTF-8 or draft. Don't send user input or internal errors back.
  } finally {
    stream.releaseLock();
  }
  return Response.json({ error: "Check your stops, dates, travellers and night allocation." }, { status: 400, headers });
}
