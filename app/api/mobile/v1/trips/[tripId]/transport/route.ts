import { requireEasyTOwner } from "@/lib/easyt/owner";
import { getTripForOwner } from "@/lib/easyt/repository";
import { exactStagingRequest } from "@/lib/easyt/mobile/android-auth-policy";
import { projectMobileTransport } from "@/lib/easyt/mobile/transport";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const error = (status: number, message: string) => Response.json({ error: message }, { status, headers });
type RouteContext = { params: Promise<{ tripId: string }> };

export async function GET(request: Request, { params }: RouteContext) {
  if (!exactStagingRequest(request)) return error(404, "Not found.");
  try {
    const owner = await requireEasyTOwner();
    if (request.headers.get("x-morrovia-expected-owner") !== owner.id) return error(403, "Account changed. Sign in again.");
    const { tripId } = await params;
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(tripId)) return error(404, "Trip not found.");
    const trip = await getTripForOwner(owner.id, tripId);
    if (!trip || trip.ownerId !== owner.id) return error(404, "Trip not found.");
    return Response.json({ transport: projectMobileTransport(trip, process.env.MORROVIA_ANDROID_TRANSPORT_MARK === "1") }, { headers });
  } catch (cause) {
    if (cause instanceof Error && cause.message === "Unauthorized") return error(401, "Sign in to open this trip.");
    return error(503, "Transport couldn’t be loaded.");
  }
}
