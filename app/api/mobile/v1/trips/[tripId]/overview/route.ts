import { requireEasyTOwner } from "@/lib/easyt/owner";
import { getTripForOwner } from "@/lib/easyt/repository";
import { exactStagingRequest } from "@/lib/easyt/mobile/android-auth-policy";
import { projectMobileOverview } from "@/lib/easyt/mobile/overview";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const error = (status: number, message: string) => Response.json({ error: message }, { status, headers });

export async function GET(request: Request, { params }: { params: Promise<{ tripId: string }> }) {
  if (!exactStagingRequest(request)) return error(404, "Not found.");
  try {
    const owner = await requireEasyTOwner();
    if (request.headers.get("x-morrovia-expected-owner") !== owner.id) return error(403, "Account changed. Sign in again.");
    const { tripId } = await params;
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(tripId)) return error(404, "Trip not found.");
    const trip = await getTripForOwner(owner.id, tripId);
    if (!trip || trip.ownerId !== owner.id) return error(404, "Trip not found.");
    return Response.json({ trip, overview: projectMobileOverview(trip) }, { headers });
  } catch (cause) {
    if (cause instanceof Error && cause.message === "Unauthorized") return error(401, "Sign in to open this trip.");
    return error(503, "Trip overview couldn’t be loaded.");
  }
}
