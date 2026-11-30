import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import type { ActivityInventoryItem } from "../activity-inventory.ts";
import { readMobileActivityJson, readMobileActivityTarget, type MobileActivityTarget, type projectMobileActivityResults } from "./activity-inventory.ts";

type Card = ReturnType<typeof projectMobileActivityResults>[number];
export type MobileActivitySelectionScope = MobileActivityTarget & { ownerId:string; tripId:string };
export type MobileActivityAddCommand = MobileActivityTarget & { operationId:string; selectionToken:string };
const ttl = 10 * 60_000;
const maxProof = 6000;
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;
const dayKey = /^[a-z0-9][a-z0-9_.:-]{0,239}$/i;
const proof = /^([a-z0-9_-]+)\.([a-z0-9_-]{43})$/i;
const scopeFields = (scope:MobileActivitySelectionScope) => [scope.ownerId,scope.tripId,scope.expectedRevision,scope.dayId,scope.stopId,scope.date];
const mac = (secret:string,scope:MobileActivitySelectionScope,body:string) => createHmac("sha256",secret)
  .update(JSON.stringify(["morrovia-android:viator-selection:v1",...scopeFields(scope),body]),"utf8").digest();

/** Only call for a normalized, eligible listing from the same authenticated browse response. */
export function mintMobileActivitySelection(secret:string, scope:MobileActivitySelectionScope, place:string, card:Card, now=Date.now()):string|null {
  if (!secret || !dayKey.test(scope.dayId) || !place) return null;
  const body=Buffer.from(JSON.stringify({v:1,expiresAt:now+ttl,place,card}),"utf8").toString("base64url");
  if (body.length + 44 > maxProof) return null;
  return body+"."+mac(secret,scope,body).toString("base64url");
}

export function verifyMobileActivitySelection(secret:string|undefined,scope:MobileActivitySelectionScope,token:string,now=Date.now()):ActivityInventoryItem|null {
  if (!secret || token.length>maxProof) return null;
  const parts=proof.exec(token);
  if (!parts || parts[0]!==token) return null;
  const signed=Buffer.from(parts[2]!,"base64url"), body=parts[1]!;
  if (signed.length!==32 || signed.toString("base64url")!==parts[2] || !timingSafeEqual(signed,mac(secret,scope,body))) return null;
  try {
    const {v,expiresAt,place,card}=JSON.parse(Buffer.from(body,"base64url").toString("utf8")) as {v:number;expiresAt:number;place:string;card:Card};
    if (v!==1 || !Number.isSafeInteger(expiresAt) || expiresAt<=now || expiresAt>now+ttl+30_000 || !place || card.source!=="viator") return null;
    return { provider:"viator",source:"viator",providerProductId:card.id,title:card.title,
      destination:{canonicalPlaceId:place,label:card.searchArea}, description:card.description,image:card.image,
      duration:card.duration,rating:card.rating,reviewCount:card.reviewCount,price:card.indicativePrice,
      provenance:{kind:"live_provider_search",provider:"viator",checkedAt:card.checkedAt}, };
  } catch { return null; }
}

export function readMobileActivityAdd(value:unknown,dayId:string):MobileActivityAddCommand|null {
  if (!value || typeof value!=="object" || Array.isArray(value) || Object.keys(value).length!==5 || dayKey.exec(dayId)?.[0]!==dayId) return null;
  const { operationId,selectionToken,expectedRevision,stopId,date }=value as Record<string,unknown>;
  const target=readMobileActivityTarget({ expectedRevision,dayId,stopId,date });
  if (!target || typeof operationId!=="string" || operationId.length!==36 || !uuid.test(operationId)
    || typeof selectionToken!=="string" || selectionToken.length>maxProof || proof.exec(selectionToken)?.[0]!==selectionToken) return null;
  return {...target,operationId:operationId.toLowerCase(),selectionToken};
}

export const readMobileActivityAddRequest=(request:Request,dayId:string)=>readMobileActivityJson(request,12_288,value=>readMobileActivityAdd(value,dayId));

/** The receipt binds the complete command, without storing a token or provider text. */
export function activityIntentDigest(scope:MobileActivitySelectionScope,command:MobileActivityAddCommand) {
  return createHash("sha256").update(JSON.stringify(["morrovia-android:viator-add:v1",...scopeFields(scope),command.operationId,command.selectionToken]),"utf8").digest("hex");
}
