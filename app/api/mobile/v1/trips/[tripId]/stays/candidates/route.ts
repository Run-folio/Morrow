import { NextRequest } from "next/server";
import { GET as mapCompatibleLocalSearch } from "@/app/api/journey-local-search/route";
import { requireEasyTOwner } from "@/lib/easyt/owner";
import { getTripForOwner } from "@/lib/easyt/repository";
import { androidStaging, exactStagingRequest } from "@/lib/easyt/mobile/android-auth-policy";
import { canPlanMobileStay } from "@/lib/easyt/mobile/stay-placement";
import { mintMobileStayChoice, mobileStayScope, projectMobileStayChoices, readMobileStayBrowse } from "@/lib/easyt/mobile/stay-choices";

export const dynamic="force-dynamic";
const headers={"Cache-Control":"private, no-store"};
const error=(status:number,message:string)=>Response.json({error:message},{status,headers});

export async function POST(request:Request,{params}:{params:Promise<{tripId:string}>}){
  if(!exactStagingRequest(request))return error(404,"Not found.");
  if(request.headers.get("origin")!==androidStaging)return error(403,"Start this request in Morrovia.");
  try{
    const owner=await requireEasyTOwner();
    if(request.headers.get("x-morrovia-expected-owner")!==owner.id)return error(403,"Account changed. Sign in again.");
    const {tripId}=await params;
    if(!/^[A-Za-z0-9_-]{1,100}$/.test(tripId))return error(404,"Trip not found.");
    const input=await readMobileStayBrowse(request);
    if(input==="too-large")return error(413,"Stay request is too long.");
    if(!input)return error(400,"Choose an overnight stop with dated stays.");
    const trip=await getTripForOwner(owner.id,tripId);
    if(!trip||trip.ownerId!==owner.id)return error(404,"Trip not found.");
    const scope=mobileStayScope(trip,input);
    if(scope.status==="changed")return error(409,"Reopen this trip to check its current overnight dates.");
    const {travellers}=scope;
    const base={tripId,revision:input.expectedRevision,stopId:input.stopId,checkIn:input.checkIn,checkOut:input.checkOut,travellers};
    const unavailable=(state:string,status:number)=>Response.json({...base,state,center:null,candidates:[]},{status,headers});
    if(process.env.MORROVIA_ANDROID_STAY_SEARCH!=="1")return unavailable("disabled",200);
    if(scope.status!=="ready")return unavailable("identity-required",422);
    // Reuse the current web server lane, not a new client/provider endpoint.
    // maplibre admits OSM only, including its existing bounded Photon hedge and cache.
    // No refresh override, traveler/visit/private IDs, dates, Google or commercial inventory are sent upstream.
    const q=new URLSearchParams({kind:"stay",mapPresentation:"maplibre",city:scope.city,country:scope.country,lon:String(scope.center[0]),lat:String(scope.center[1]),locale:"en"});
    if(scope.canonicalPlaceId)q.set("canonicalPlaceId",scope.canonicalPlaceId);
    const source=await mapCompatibleLocalSearch(new NextRequest(androidStaging+"/api/journey-local-search?"+q));
    if(!source.ok)return unavailable("unavailable",503);
    const payload=await source.json();
    if(payload.source!=="OpenStreetMap"||payload.inventory===true||payload.unavailable===true||!Array.isArray(payload.places))return unavailable("unavailable",503);
    if(payload.searchStatus==="empty"&&payload.places.length===0)return unavailable("empty",200);
    if(payload.searchStatus!=="ready")return unavailable("unavailable",503);
    const rows=projectMobileStayChoices(payload.places,scope.center);
    if(!rows.length)return unavailable("unavailable",503);
    const key=process.env.BETTER_AUTH_SECRET?.trim();
    const eligible=Boolean(key&&canPlanMobileStay(trip,{...input,travellers}));
    const candidates=rows.map(card=>{
      const selectionToken=eligible?mintMobileStayChoice(key!,{...input,ownerId:owner.id,tripId,travellers},card):null;
      return selectionToken?{...card,selectionToken}:card;
    });
    return Response.json({...base,state:"ready",center:scope.center,candidates},{headers});
  }catch(cause){
    if(cause instanceof Error&&cause.message==="Unauthorized")return error(401,"Sign in to browse stays.");
    return error(503,"Mapped stays couldn’t be loaded.");
  }
}
