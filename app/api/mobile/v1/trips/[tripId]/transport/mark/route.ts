import { requireEasyTOwner } from "@/lib/easyt/owner";
import { markMobileTransportForOwner } from "@/lib/easyt/repository";
import { androidStaging, exactStagingRequest } from "@/lib/easyt/mobile/android-auth-policy";
import { readMobileTransportMarkRequest } from "@/lib/easyt/mobile/transport-mark";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const error = (status: number, message: string, reason?: string) =>
  Response.json(reason ? { error: message, reason } : { error: message }, { status, headers });

export async function POST(request: Request, { params }: { params: Promise<{ tripId: string }> }) {
  if (!exactStagingRequest(request) || process.env.MORROVIA_ANDROID_TRANSPORT_MARK !== "1") return error(404, "Not found.");
  if (request.headers.get("origin") !== androidStaging) return error(403, "Start this request in Morrovia.");
  try {
    const owner = await requireEasyTOwner();
    if (request.headers.get("x-morrovia-expected-owner") !== owner.id) return error(403, "Account changed. Sign in again.");
    const { tripId } = await params;
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(tripId)) return error(404, "Trip not found.");
    const input = await readMobileTransportMarkRequest(request);
    if (input === "too-large") return error(413, "Transport mark is too long.");
    if (!input) return error(400, "Select a dated connection from this trip.");
    const result = await markMobileTransportForOwner(owner.id, tripId, input);
    if (result.outcome === "not-found") return error(404, "Trip not found.");
    if (result.outcome === "conflict") return error(409, "Morrovia couldn’t confirm this mark.", result.reason);
    return Response.json(result, { status: result.outcome === "marked" ? 201 : 200, headers });
  } catch (cause) {
    if (cause instanceof Error && cause.message === "Unauthorized") return error(401, "Sign in to mark this connection.");
    return error(503, "Morrovia couldn’t confirm this mark. Retry the original request.");
  }
}
