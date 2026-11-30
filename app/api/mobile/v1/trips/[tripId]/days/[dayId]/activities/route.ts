import { requireEasyTOwner } from "@/lib/easyt/owner";
import { placeViatorActivityForOwner } from "@/lib/easyt/repository";
import { androidStaging, exactStagingRequest } from "@/lib/easyt/mobile/android-auth-policy";
import { activityIntentDigest, readMobileActivityAddRequest, verifyMobileActivitySelection } from "@/lib/easyt/mobile/activity-selection";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store" };
const error=(status:number,message:string,reason?:string)=>Response.json(reason?{error:message,reason}:{error:message},{status,headers});

export async function POST(request:Request,{params}:{params:Promise<{tripId:string;dayId:string}>}) {
  if (!exactStagingRequest(request)) return error(404,"Not found.");
  if (request.headers.get("origin")!==androidStaging) return error(403,"Start this request in Morrovia.");
  try {
    const owner=await requireEasyTOwner();
    if (request.headers.get("x-morrovia-expected-owner")!==owner.id) return error(403,"Account changed. Sign in again.");
    const {tripId,dayId}=await params;
    if (!/^[A-Za-z0-9_-]{1,100}$/.test(tripId)) return error(404,"Trip not found.");
    const command=await readMobileActivityAddRequest(request,dayId);
    if (command==="too-large") return error(413,"Activity selection is too long.");
    if (!command) return error(400,"Choose an activity for your saved day.");
    const { operationId,expectedRevision,stopId,date,selectionToken }=command;
    const scope={ownerId:owner.id,tripId,expectedRevision,dayId,stopId,date};
    const item=verifyMobileActivitySelection(process.env.BETTER_AUTH_SECRET?.trim(),scope,selectionToken);
    const intentDigest=activityIntentDigest(scope,command);
    const result=await placeViatorActivityForOwner(owner.id,tripId,{operationId,intentDigest,expectedRevision,dayId,stopId,date,item});
    if (result.outcome==="not-found") return error(404,"Trip not found.");
    if (result.outcome==="conflict") return error(409,"Morrovia couldn’t confirm this activity on the selected day.",result.reason);
    return Response.json(result,{status:result.outcome==="added"?201:200,headers});
  } catch(cause) {
    if (cause instanceof Error && cause.message==="Unauthorized") return error(401,"Sign in to add this activity.");
    return error(503,"Morrovia couldn’t confirm the save. The original selection can be retried.");
  }
}
