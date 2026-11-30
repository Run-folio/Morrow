import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { stopGeographicPlace, validatedPlaceCoordinates } from "../geographic-binding.ts";
import { localPlaceWithinCanonicalScope } from "../local-place-geography.ts";
import type { JourneyLocalPlace } from "../local-place.ts";
import { parseIsoDate } from "../trip-lifecycle.ts";
import type { EasyTTrip } from "../trip.ts";
import { readMobileActivityJson } from "./activity-inventory.ts";
import { projectMobileStays } from "./stays.ts";

export type MobileStayScope = {expectedRevision:string;stopId:string;checkIn:string;checkOut:string};
type OwnerScope = MobileStayScope & {ownerId:string;tripId:string;travellers:number};
type Point = [number,number];
type Candidate = {id:string;name:string;address:string|null;coordinates:Point};
const proof=/^([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]{43})$/;
const uuid=/^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const revision=/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const candidateId=/^(?:osm|photon)-[A-Za-z0-9_.-]{1,100}$/;
const lodging=/^(?:hotel|hostel|guest[_ ]?house|motel|apartment)$/i;
const text=(value:unknown,max:number)=>typeof value==="string"&&value.trim()&&value.length<=max&&!/[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u.test(value)?value.trim():null;
const point=(value:unknown):value is Point=>Array.isArray(value)&&value.length===2&&Number.isFinite(value[0])&&Math.abs(value[0])<=180&&Number.isFinite(value[1])&&Math.abs(value[1])<=90;
const party=(value:unknown):value is number=>typeof value==="number"&&Number.isSafeInteger(value)&&value>=1&&value<=16;

export function readMobileStayScope(body:unknown):MobileStayScope|null {
  if (!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==4)return null;
  const {expectedRevision,stopId,checkIn,checkOut}=body as Record<string,unknown>;
  if (typeof expectedRevision!=="string"||revision.exec(expectedRevision)?.[0]!==expectedRevision||!Number.isFinite(Date.parse(expectedRevision))||!parseIsoDate(expectedRevision.slice(0,10))
    ||typeof stopId!=="string"||text(stopId,190)!==stopId||typeof checkIn!=="string"||checkIn.length!==10||!parseIsoDate(checkIn)
    ||typeof checkOut!=="string"||checkOut.length!==10||!parseIsoDate(checkOut)||checkOut<=checkIn)return null;
  return {expectedRevision,stopId,checkIn,checkOut};
}
export const readMobileStayBrowse=(request:Request)=>readMobileActivityJson(request,4096,readMobileStayScope);

export function mobileStayScope(trip:EasyTTrip,input:MobileStayScope){
  if(trip.updatedAt!==input.expectedRevision)return {status:"changed" as const};
  const ptr=projectMobileStays(trip).stops.find(s=>s.id===input.stopId);
  const stop=trip.stops.find(s=>s.id===input.stopId);
  if(!ptr||!stop||!ptr.nights||ptr.checkIn!==input.checkIn||ptr.checkOut!==input.checkOut||!party(trip.travellers))return {status:"changed" as const};
  const center=validatedPlaceCoordinates(stopGeographicPlace(stop));
  const city=text(stop.name,120),country=text(stop.country,80);
  if(!center||!city||!country)return {status:"identity-required" as const,travellers:trip.travellers};
  return {status:"ready" as const,center,city,country,canonicalPlaceId:stop.canonicalPlaceId,travellers:trip.travellers};
}

/** Only the existing map-compatible OSM lane: never include Google/seller data, prices, images, URLs or room offers. */
export function projectMobileStayChoices(raw:readonly unknown[],center:Point):Candidate[] {
  if(raw.length>100||!point(center))return [];
  const ids=new Set<string>(),duplicates=new Set<string>();
  const candidates=raw.flatMap(value=>{
    if(!value||typeof value!=="object"||Array.isArray(value))return [];
    const {id:sourceId,name:label,address,category,coordinates,provider,commercialProvider,availability}=value as Record<string,unknown>;
    // Overpass and Photon have distinct IDs in the existing web response. Overpass uses a numeric string.
    const id=typeof sourceId==="string"&&/^\d{1,20}$/.test(sourceId)?`osm-${sourceId}`:sourceId;
    const name=text(label,180);
    if(provider!=="openstreetmap"||commercialProvider!==undefined||availability==="available"||typeof id!=="string"||candidateId.exec(id)?.[0]!==id
      ||!name||typeof category!=="string"||!lodging.test(category)||!point(coordinates)
      ||!localPlaceWithinCanonicalScope({anchor:center,candidate:coordinates,radiusKm:10}))return [];
    if(ids.has(id))duplicates.add(id);ids.add(id);
    return [{id,name,address:text(address,240),coordinates}];
  });
  return candidates.filter(item=>!duplicates.has(item.id)).slice(0,8);
}

const fields=(scope:OwnerScope)=>[scope.ownerId,scope.tripId,scope.expectedRevision,scope.stopId,scope.checkIn,scope.checkOut,scope.travellers];
const mac=(key:string,scope:OwnerScope,body:string)=>createHmac("sha256",key).update(JSON.stringify(["morrovia-android:osm-stay-choice:v1",...fields(scope),body])).digest();
export function mintMobileStayChoice(key:string,scope:OwnerScope,card:Candidate,now=Date.now()){
  if(!key)return null;
  const body=Buffer.from(JSON.stringify({expiresAt:now+600_000,card}),"utf8").toString("base64url");
  return body.length+44<=4096?body+"."+mac(key,scope,body).toString("base64url"):null;
}
export function verifyMobileStayChoice(key:string|undefined,scope:OwnerScope,token:string,now=Date.now()):JourneyLocalPlace|null {
  if(!key||token.length>4096)return null;
  const parts=proof.exec(token);if(!parts||parts[0]!==token)return null;
  const body=parts[1]!,sig=Buffer.from(parts[2]!,"base64url");
  if(sig.length!==32||sig.toString("base64url")!==parts[2]||!timingSafeEqual(sig,mac(key,scope,body)))return null;
  try{
    const {expiresAt,card}=JSON.parse(Buffer.from(body,"base64url").toString("utf8")) as {expiresAt:number;card:Candidate};
    if(!Number.isSafeInteger(expiresAt)||expiresAt<=now||expiresAt>now+630_000||!card||!candidateId.test(card.id)||!point(card.coordinates))return null;
    return {id:card.id,name:card.name,address:card.address??"",coordinates:card.coordinates,category:"stay",provider:"openstreetmap",availability:"check",mapsUrl:""};
  }catch{return null;}
}
function readSave(body:unknown){
  if(!body||typeof body!=="object"||Array.isArray(body)||Object.keys(body).length!==7)return null;
  const {expectedRevision,stopId,checkIn,checkOut,travellers,operationId,selectionToken}=body as Record<string,unknown>;
  const scope=readMobileStayScope({expectedRevision,stopId,checkIn,checkOut});
  if(!scope||!party(travellers)||typeof operationId!=="string"||uuid.exec(operationId)?.[0]!==operationId||typeof selectionToken!=="string"
    ||selectionToken.length>4096||proof.exec(selectionToken)?.[0]!==selectionToken)return null;
  return {...scope,travellers,operationId:operationId.toLowerCase(),selectionToken};
}
export const readMobileStaySave=(request:Request)=>readMobileActivityJson(request,8192,readSave);
export function mobileStayIntentDigest(scope:OwnerScope,operationId:string,selectionToken:string){
  return createHash("sha256").update(JSON.stringify(["morrovia-android:osm-stay-plan:v1",...fields(scope),operationId,selectionToken]),"utf8").digest("hex");
}
