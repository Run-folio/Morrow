import { requireEasyTOwner } from "@/lib/easyt/owner";
import { createPersonalPlanForOwner } from "@/lib/easyt/repository";
import { androidStaging, exactStagingRequest } from "@/lib/easyt/mobile/android-auth-policy";
import { readPersonalPlanBody } from "@/lib/easyt/personal-plans";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const error = (status: number, message: string, reason?: string) =>
  Response.json(reason ? { error: message, category: "conflict", reason } : { error: message }, { status, headers });

export async function POST(request: Request, { params }: { params: Promise<{ tripId: string }> }) {
  if (!exactStagingRequest(request)) return error(404, "Not found.");
  if (request.headers.get("origin") !== androidStaging) return error(403, "Start this request in Morrovia.");
  try {
    const owner = await requireEasyTOwner();
    if (request.headers.get("x-morrovia-expected-owner") !== owner.id) return error(403, "Account changed. Sign in again.");
    const { tripId } = await params;
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(tripId)) return error(404, "Trip not found.");
    const input = await readPersonalPlanBody(request);
    if (input === "too-large") return error(413, "This plan is too long.");
    if (!input) return error(400, "Check the plan details and try again.");
    const result = await createPersonalPlanForOwner(owner.id, tripId, input);
    if (result.outcome === "not-found") return error(404, "Trip not found.");
    if (result.outcome === "conflict") return error(409, "Morrovia couldn’t confirm this plan on the selected day.", result.reason);
    return Response.json(result, { status: result.outcome === "created" ? 201 : 200, headers });
  } catch (cause) {
    if (cause instanceof Error && cause.message === "Unauthorized") return error(401, "Sign in to save a plan.");
    return error(503, "Morrovia couldn’t confirm this save. Keep your draft and try again.");
  }
}
