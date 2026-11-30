import assert from "node:assert/strict";
import test from "node:test";
import { mobileActivitySearchTarget, projectMobileActivityResults, readMobileActivityRequest, readMobileActivityTarget } from "../lib/easyt/mobile/activity-inventory.ts";
import { createMobileTripDraft } from "../lib/easyt/mobile/trip-draft.ts";
import type { ActivityInventoryItem } from "../lib/easyt/activity-inventory.ts";

function fixture() {
  const tokyo = { name: "Tokyo", country: "Japan", canonicalPlaceId: "tokyo", coordinates: [139.6917, 35.6895], nights: 2 };
  const kyoto = { name: "Kyoto", country: "Japan", canonicalPlaceId: "kyoto", coordinates: [135.7681, 35.0116], nights: 2 };
  const trip = createMobileTripDraft({ id: "trip-363fc5f5-45c4-4c7d-87f8-cd974087d92f", startDate: "2027-03-03", endDate: "2027-03-09", travellers: 2, stops: [tokyo, kyoto, tokyo] });
  assert.ok(trip);
  const day = trip.planItems.find(item => item.stopId === trip.stops[2]?.id);
  assert.ok(day);
  return {trip, target: {expectedRevision:trip.updatedAt,dayId:day.id,stopId:day.stopId,date:day.date!}};
}

test("only the caller’s exact revision/day/occurrence/date are accepted; client geography and provider claims are not inputs", () => {
  const {trip,target} = fixture();
  assert.deepEqual(readMobileActivityTarget(target),target);
  assert.equal(readMobileActivityTarget({...target, destination:{ name:"Other city" }}),null);
  assert.equal(readMobileActivityTarget({...target,date:"2027-02-30"}),null);
  assert.equal(readMobileActivityTarget({...target,dayId:"a\nspoofed day"}),null);
  const valid=mobileActivitySearchTarget(trip,target);
  assert.equal(valid.status,"ready");
  if(valid.status!=="ready")throw new Error("missing canonical target");
  assert.deepEqual(valid.input.destination.coordinates,{longitude:139.6917,latitude:35.6895});
  assert.equal(valid.input.destination.canonicalPlaceId,"tokyo");
  assert.equal(mobileActivitySearchTarget(trip,{...target,expectedRevision:"2026-01-01T00:00:00.000Z"}).status,"revision-changed");
  assert.equal(mobileActivitySearchTarget(trip,{...target,stopId:trip.stops[0]!.id}).status,"day-changed");
});

test("saved but not verified geography cannot leak into a provider request", () => {
  const {trip,target} = fixture();
  trip.stops[2]!.longitude = -70;
  assert.deepEqual(mobileActivitySearchTarget(trip,target),{status:"identity-required"});
});

test("activity request rejects oversized actual bodies, malformed UTF-8 and unapproved media",async()=>{
  const req=(body:BodyInit,contentType="application/json")=>new Request("https://staging.morrovia.com",{method:"POST",body,headers:{"content-type":contentType}});
  const {target}=fixture();
  assert.deepEqual(await readMobileActivityRequest(req(JSON.stringify(target))),target);
  assert.equal(await readMobileActivityRequest(req(JSON.stringify(target),"text/plain")),null);
  assert.equal(await readMobileActivityRequest(req(new Uint8Array([0xff]))),null);
  assert.equal(await readMobileActivityRequest(req("a".repeat(4097))),"too-large");
});

const listing:ActivityInventoryItem = {provider:"viator",source:"viator",providerProductId:"123ABC",title:"Food and culture walk",
  description:"A guided walk.",destination:{canonicalPlaceId:"tokyo",label:"Tokyo",providerDestinationId:"secret_taxonomy"},
  image:"https://media.tacdn.com/media/attractions-splice/a.jpg",rating:4.8,reviewCount:43,duration:{fixedMinutes:150},price:{amount:24,currency:"GBP"},
  productUrl:"https://www.viator.com/tours/Tokyo/example",provenance:{kind:"live_provider_search",provider:"viator",checkedAt:"2026-11-29T00:00:00.000Z"}};

test("activity projection preserves curated evidence and reviewed imagery without bookability or opaque outbound URLs",()=>{
  const rows=projectMobileActivityResults([listing,listing],"tokyo");
  assert.deepEqual(rows,[{id:"123ABC",source:"viator",title:"Food and culture walk",description:"A guided walk.",searchArea:"Tokyo",image:listing.image,
    rating:4.8,reviewCount:43,duration:{fixedMinutes:150},indicativePrice:{amount:24,currency:"GBP"},checkedAt:"2026-11-29T00:00:00.000Z"}]);
  assert.doesNotMatch(JSON.stringify(rows),/secret_taxonomy|productUrl|bookable|available/);
});

test("drops wrong-destination listings and omits questionable imagery or number claims instead of inventing placeholders",()=>{
  const mismatched={...listing,destination:{...listing.destination,canonicalPlaceId:"kyoto"}};
  const risky={...listing,image:"https://media.tacdn.com.evil.invalid/hero.jpg",rating:Infinity,reviewCount:-1,duration:{fromMinutes:240,toMinutes:30},price:{amount:-2,currency:"GBP"}};
  const rows=projectMobileActivityResults([mismatched,risky],"tokyo");
  assert.deepEqual(rows,[{id:"123ABC",source:"viator",title:"Food and culture walk",description:"A guided walk.",searchArea:"Tokyo",checkedAt:"2026-11-29T00:00:00.000Z"}]);
});
