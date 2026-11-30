import type { ActivityInventoryItem } from "../activity-inventory.ts";
import { stopGeographicPlace, validatedPlaceCoordinates } from "../geographic-binding.ts";
import { personalPlanDayIsCurrent } from "../personal-plans.ts";
import { parseIsoDate } from "../trip-lifecycle.ts";
import type { EasyTTrip } from "../trip.ts";
import type { ViatorProductSearchInput } from "../viator-affiliate.server.ts";

export type MobileActivityTarget = { expectedRevision:string; dayId:string; stopId:string; date:string };
type Search = { status:"ready"; input:ViatorProductSearchInput } | { status:"revision-changed"|"day-changed"|"identity-required" };
const currencies = new Set(["GBP", "USD", "EUR", "AUD", "CAD", "NZD", "CHF", "JPY"]);
const control = /[\u0000-\u001f\u007f-\u009f\ud800-\udfff]/u;
const revisionTime = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?Z$/;
const safeText = (value:unknown, limit:number) => typeof value === "string" && value.length <= limit
  && value.trim() && !control.test(value) ? value.trim() : undefined;
const exactText = (value:unknown, limit:number): value is string => typeof value === "string" && safeText(value, limit) === value;
const validRevision = (value:unknown): value is string => typeof value === "string" && revisionTime.exec(value)?.[0] === value
  && Boolean(parseIsoDate(value.slice(0,10))) && Number.isFinite(Date.parse(value));

export function readMobileActivityTarget(value:unknown):MobileActivityTarget|null {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length !== 4) return null;
  const { expectedRevision,dayId,stopId,date } = value as Record<string,unknown>;
  if (!validRevision(expectedRevision) || !exactText(dayId,240) || !exactText(stopId,240)
    || !exactText(date,10) || date.length !== 10 || !parseIsoDate(date)) return null;
  return { expectedRevision,dayId,stopId,date };
}

export async function readMobileActivityJson<T>(request:Request,cap:number,parse:(value:unknown)=>T|null):Promise<T|"too-large"|null> {
  const announced=request.headers.get("content-length");
  if (request.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase()!=="application/json") return null;
  if (announced!==null && (!/^\d+$/.test(announced) || Number(announced)>cap)) return "too-large";
  const reader=request.body?.getReader();
  if (!reader) return null;
  const decoder=new TextDecoder("utf-8",{fatal:true});
  let json="",bytes=0;
  try {
    for (;;) {
      const {done,value}=await reader.read();
      if (done) break;
      bytes+=value.byteLength;
      if (bytes>cap) { await reader.cancel().catch(()=>undefined); return "too-large"; }
      json+=decoder.decode(value,{stream:true});
    }
    return parse(JSON.parse(json+decoder.decode()));
  } catch { return null; }
  finally { reader.releaseLock(); }
}
export const readMobileActivityRequest = (request:Request) => readMobileActivityJson(request,4096,readMobileActivityTarget);

/** Route search is derived from the verified persisted occurrence, not caller/prototype geography. */
export function mobileActivitySearchTarget(trip:EasyTTrip, target:MobileActivityTarget):Search {
  if (target.expectedRevision !== trip.updatedAt) return { status:"revision-changed" };
  if (!personalPlanDayIsCurrent(trip,target)) return { status:"day-changed" };
  const matches = trip.stops.filter(stop => stop.id === target.stopId);
  if (matches.length !== 1) return { status:"day-changed" };
  const stop = matches[0]!;
  const coord = validatedPlaceCoordinates(stopGeographicPlace(stop));
  const canonicalPlaceId = safeText(stop.canonicalPlaceId,160), name = safeText(stop.name,120), country = safeText(stop.country,80);
  if (!coord || !canonicalPlaceId || !name || !country) return { status:"identity-required" };
  const countryCode = /^[A-Z]{2}$/.test(stop.countryCode??"") ? stop.countryCode : undefined;
  const region = safeText(stop.region,120);
  const placeType = safeText(stop.geographicBinding?.placeType,40);
  const currency = currencies.has(trip.currency) ? trip.currency : undefined;
  return { status:"ready",input:{ count:8, locale:"en-GB", ...(currency?{currency}:{}), destination:{
    canonicalPlaceId, name, country, ...(countryCode?{countryCode}:{}), ...(region?{region}:{}), ...(placeType?{placeType}:{}),
    coordinates:{longitude:coord[0],latitude:coord[1]},
  } } };
}

function reviewedImage(value:unknown) {
  if (!exactText(value,1500) || !value.startsWith("https://")) return undefined;
  try {
    const url=new URL(value);
    if (url.protocol!=="https:" || url.username || url.password || url.port || url.hash
      || !/(?:^|\.)(?:tacdn\.com|tripadvisor\.com)$/i.test(url.hostname)) return undefined;
    if (/(?:^|[\s/_.-])(?:route[-_ ]?map|map|diagram|floor[-_ ]?plan|plan|screenshot|screen[-_ ]?shot|schematic|chart)(?:[\s/_.-]|$)/i.test(url.pathname)) return undefined;
    return value;
  } catch { return undefined; }
}
const boundedNumber = (value:unknown,min:number,max:number): value is number =>
  typeof value === "number" && Number.isFinite(value) && value >= min && value <= max;

/** These are listing facts, never quotations, booking/availability state or outbound actions. */
export function projectMobileActivityResults(items:readonly ActivityInventoryItem[], canonicalPlaceId:string) {
  const seen = new Set<string>();
  return items.slice(0,20).flatMap(item => {
    // Viator returns an inventory search area, not a venue or pickup location.
    const id = item.providerProductId, title = safeText(item.title,180), searchArea = safeText(item.destination?.label,180);
    const checkedAt = item.provenance?.checkedAt;
    if (item.provider!=="viator" || item.source!=="viator" || item.provenance?.kind!=="live_provider_search"
      || item.provenance.provider!=="viator" || !validRevision(checkedAt) || item.destination?.canonicalPlaceId!==canonicalPlaceId
      || typeof id!=="string" || !/^[a-z0-9_-]{1,80}$/i.test(id) || seen.has(id) || !title || !searchArea || seen.size>=8) return [];
    seen.add(id);
    const description = safeText(item.description,300), image = reviewedImage(item.image);
    const price = item.price && currencies.has(item.price.currency) && boundedNumber(item.price.amount,0,1_000_000)
      ? { amount:item.price.amount, currency:item.price.currency } : undefined;
    const { fixedMinutes,fromMinutes,toMinutes } = item.duration??{};
    const duration = boundedNumber(fixedMinutes,1,43_200) ? { fixedMinutes }
      : boundedNumber(fromMinutes,1,43_200) && boundedNumber(toMinutes,fromMinutes,43_200) ? { fromMinutes,toMinutes } : undefined;
    return [{ id,source:"viator" as const,title,searchArea,checkedAt,
      ...(description?{description}:{}), ...(image?{image}:{}), ...(duration?{duration}:{}), ...(price?{indicativePrice:price}:{}),
      ...(boundedNumber(item.rating,0,5)?{rating:item.rating}:{}),
      ...(boundedNumber(item.reviewCount,0,10_000_000)&&Number.isSafeInteger(item.reviewCount)?{reviewCount:item.reviewCount}:{}),
    }];
  });
}
