import { requireEasyTOwner } from "@/lib/easyt/owner";
import { planMobileStayForOwner } from "@/lib/easyt/repository";
import { androidStaging, exactStagingRequest } from "@/lib/easyt/mobile/android-auth-policy";
import { mobileStayIntentDigest, readMobileStaySave, verifyMobileStayChoice } from "@/lib/easyt/mobile/stay-choices";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
const error=(status:number,message:string,reason?:string)=>Response.json(reason?{error:message,reason}:{error:message},{status,headers});

export async function POST(request:Request,{params}:{params:Promise<{tripId:string}>}){
  if(!exactStagingRequest(request))return error(404,"Not found.");
  if(request.headers.get("origin")!==androidStaging)return error(403,"Start this request in Morrovia.");
  try{
    const owner=await requireEasyTOwner();
    if(request.headers.get("x-morrovia-expected-owner")!==owner.id)return error(403,"Account changed. Sign in again.");
    const {tripId}=await params;
    if(!/^[A-Za-z0-9_-]{1,100}$/.test(tripId))return error(404,"Trip not found.");
    const input=await readMobileStaySave(request);
    if(input==="too-large")return error(413,"Stay selection is too long.");
    if(!input)return error(400,"Choose a mapped stay for your saved overnight stop.");
    const {selectionToken,operationId,...visit}=input, scope={...visit,ownerId:owner.id,tripId};
    const key=process.env.MORROVIA_ANDROID_STAY_SEARCH==="1"?process.env.BETTER_AUTH_SECRET?.trim():undefined;
    const place=verifyMobileStayChoice(key,scope,selectionToken);
    const result=await planMobileStayForOwner(owner.id,tripId,{...visit,operationId,intentDigest:mobileStayIntentDigest(scope,operationId,selectionToken),place});
    if(result.outcome==="not-found")return error(404,"Trip not found.");
    if(result.outcome==="conflict")return error(409,"Morrovia couldn’t confirm this planned stay.",result.reason);
    return Response.json(result,{status:result.outcome==="planned"?201:200,headers});
  }catch(cause){
    if(cause instanceof Error&&cause.message==="Unauthorized")return error(401,"Sign in to plan this stay.");
    return error(503,"Morrovia couldn’t confirm the stay. Retry the original selection.");
  }
}
