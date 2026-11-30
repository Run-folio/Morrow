import { requireEasyTOwner } from "@/lib/easyt/owner";
import { getTripForOwner } from "@/lib/easyt/repository";
import { androidStaging, exactStagingRequest } from "@/lib/easyt/mobile/android-auth-policy";
import { mobileActivitySearchTarget, projectMobileActivityResults, readMobileActivityRequest } from "@/lib/easyt/mobile/activity-inventory";
import { mintMobileActivitySelection } from "@/lib/easyt/mobile/activity-selection";
import { ViatorAffiliateClient, ViatorAffiliateError } from "@/lib/easyt/viator-affiliate.server";
import { providerFailureAssessment } from "@/lib/easyt/planning-provider-assessment";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const error = (status:number,message:string) => Response.json({error:message},{status,headers});

/** Listing retrieval is read-only. The POST body keeps private trip dates out of request URLs. */
export async function POST(request:Request,{params}:{params:Promise<{tripId:string}>}) {
  if (!exactStagingRequest(request)) return error(404,"Not found.");
  if (request.headers.get("origin")!==androidStaging) return error(403,"Start this request in Morrovia.");
  try {
    const owner=await requireEasyTOwner();
    if (request.headers.get("x-morrovia-expected-owner")!==owner.id) return error(403,"Account changed. Sign in again.");
    const {tripId}=await params;
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(tripId)) return error(404,"Trip not found.");
    const target=await readMobileActivityRequest(request);
    if (target==="too-large") return error(413,"Activity request is too long.");
    if (!target) return error(400,"Choose a saved day in your itinerary.");
    const trip=await getTripForOwner(owner.id,tripId);
    if (!trip || trip.ownerId!==owner.id) return error(404,"Trip not found.");
    const query=mobileActivitySearchTarget(trip,target);
    if (query.status==="revision-changed"||query.status==="day-changed") return error(409,"Refresh this trip to load activities for the current day.");
    const scope={tripId,revision:trip.updatedAt,dayId:target.dayId,stopId:target.stopId,date:target.date,availability:"not-checked"};
    if (query.status!=="ready") return Response.json({...scope,activities:[],state:"identity-required",retryable:false},{status:422,headers});
    try {
      // The existing client owns configuration, admission, destination resolution and cache policy.
      const {activities}=await new ViatorAffiliateClient().searchActivitiesWithDiagnostics(query.input);
      const secret=process.env.BETTER_AUTH_SECRET?.trim();
      const cards=projectMobileActivityResults(activities,query.input.destination.canonicalPlaceId).map(card=>{
        const selectionToken=secret&&trip.status!=="archived"
          ? mintMobileActivitySelection(secret,{ownerId:owner.id,tripId,...target},query.input.destination.canonicalPlaceId,card)
          : null;
        return selectionToken?{...card,selectionToken}:card;
      });
      return Response.json({...scope,activities:cards,state:cards.length?"ready":activities.length?"incomplete":"empty"},{headers});
    } catch (cause) {
      const category=cause instanceof ViatorAffiliateError?cause.category:"unavailable";
      const assessment=providerFailureAssessment(category,"commercial-inventory",0);
      const status=category==="identity"?422:category==="rate_limited"?429:503;
      const retryAfter=cause instanceof ViatorAffiliateError && typeof cause.retryAfterSeconds==="number" && Number.isFinite(cause.retryAfterSeconds)
        && cause.retryAfterSeconds>0?String(Math.min(86_400,Math.ceil(cause.retryAfterSeconds))):null;
      return Response.json({...scope,activities:[],state:category==="identity"?"identity-required":"unavailable",retryable:assessment.retryable},
        {status,headers:{...headers,...(retryAfter?{"Retry-After":retryAfter}:{})}});
    }
  } catch (cause) {
    if (cause instanceof Error && cause.message==="Unauthorized") return error(401,"Sign in to see activities for this trip.");
    return error(503,"Activities couldn’t be loaded.");
  }
}
