import assert from "node:assert/strict";
import test from "node:test";
import type { ActivityInventoryItem } from "../lib/easyt/activity-inventory.ts";
import { createMobileTripDraft } from "../lib/easyt/mobile/trip-draft.ts";
import { prepareMobileViatorPlacement, replayMobileViatorPlacement, withoutMobileViatorOperationMarkers, type MobileViatorPlacement } from "../lib/easyt/mobile/activity-placement.ts";

const operationId = "cfaadd7a-a53a-4d21-8030-83fbd14ab7eb";
const digest = "9".repeat(64);
function fixture() {
  const tokyo = { name:"Tokyo",country:"Japan",canonicalPlaceId:"tokyo",coordinates:[139.6917,35.6895],nights:2 };
  const kyoto = { name:"Kyoto",country:"Japan",canonicalPlaceId:"kyoto",coordinates:[135.7681,35.0116],nights:2 };
  const trip = createMobileTripDraft({id:"trip-363fc5f5-45c4-4c7d-87f8-cd974087d92f",startDate:"2027-03-03",endDate:"2027-03-09",travellers:2,stops:[tokyo,kyoto,tokyo]});
  assert.ok(trip);
  const day = trip.planItems.find((item) => item.stopId === trip.stops.at(-1)?.id)!;
  assert.ok(day);
  const item: ActivityInventoryItem = {provider:"viator",source:"viator",providerProductId:"91324P2",title:"Museum visit",
    destination:{canonicalPlaceId:"tokyo",label:"Tokyo",providerDestinationId:"private-taxonomy-marker"},
    productUrl:"https://viator.com/not-an-action-in-this-slice",
    duration:{fixedMinutes:420},provenance:{kind:"live_provider_search",provider:"viator",checkedAt:"2026-11-29T06:00:00.000Z"}};
  const input: MobileViatorPlacement = {operationId,intentDigest:digest,dayId:day.id,stopId:day.stopId,date:day.date,expectedRevision:trip.updatedAt,item};
  return {trip,item,day,input};
}

test("uses real canonical scheduling and preserves unassigned time with one exact day note", () => {
  const {trip,input,day} = fixture();
  const old = JSON.stringify(trip);
  const result = prepareMobileViatorPlacement(trip,input);
  if (result.outcome!=="ready") throw new Error(result.reason);
  assert.equal(result.idea.stopId,day.stopId);
  assert.equal(result.idea.dayId,day.id);
  assert.equal(result.idea.dayPart,null);
  assert.equal(result.idea.startsAt,undefined);
  assert.equal(result.idea.mobilePlacementOperationId,operationId);
  assert.equal(result.idea.source,"live-provider-inventory");
  assert.ok(result.nextDay.notes.includes("Museum visit"));
  assert.ok(result.trip.brief.customActivities?.[day.dayNumber]?.includes("Museum visit"));
  assert.equal(result.trip.brief.bookings,trip.brief.bookings);
  assert.doesNotMatch(JSON.stringify(result.idea),/private-taxonomy-marker|not-an-action-in-this-slice/);
  assert.ok(!result.trip.planItems.some(row=>row.id!==day.id&&row.notes.includes("Museum visit")));
  assert.equal(JSON.stringify(trip),old);
});

test("fails closed on wrong occurrence/destination, stale revision, expiry and destructive title or placement collisions", () => {
  const {trip,item,input,day} = fixture();
  const reason = (patch: Partial<MobileViatorPlacement>) => prepareMobileViatorPlacement(trip,{...input,...patch});
  assert.deepEqual(reason({stopId:trip.stops[0]!.id}),{outcome:"conflict",reason:"day-changed"});
  assert.deepEqual(reason({item:{...item,destination:{...item.destination,canonicalPlaceId:"kyoto"}}}),{outcome:"conflict",reason:"invalid-selection"});
  assert.deepEqual(reason({expectedRevision:"2000-01-01T00:00:00.000Z"}),{outcome:"conflict",reason:"revision-changed"});
  assert.deepEqual(reason({item:null}),{outcome:"conflict",reason:"selection-expired"});
  day.notes.push(" Museum  Visit ");
  assert.deepEqual(reason({}),{outcome:"conflict",reason:"title-conflict"});
  day.notes.pop();
  const first = prepareMobileViatorPlacement(trip,input);
  if (first.outcome!=="ready") throw new Error(first.reason);
  const otherDay = trip.planItems.find(row=>row.stopId===day.stopId && row.id!==day.id)!;
  assert.ok(otherDay);
  assert.deepEqual(prepareMobileViatorPlacement(first.trip,{...input,dayId:otherDay.id,date:otherDay.date}),{outcome:"conflict",reason:"other-day"});
});

test("an expired exact replay needs a retained receipt and the still-live canonical placement", () => {
  const {trip,input,item} = fixture();
  const first = prepareMobileViatorPlacement(trip,input);
  if (first.outcome!=="ready") throw new Error(first.reason);
  const receipt = {operationId,intentDigest:digest,ideaId:first.idea.id,productId:item.providerProductId};
  const retry = {...input,item:null,expectedRevision:"2000-01-01T00:00:00.000Z"};
  assert.equal(replayMobileViatorPlacement(first.trip,retry,receipt).outcome,"already-saved");
  assert.deepEqual(replayMobileViatorPlacement(first.trip,{...retry,intentDigest:"8".repeat(64)},receipt),{outcome:"conflict",reason:"operation-conflict"});
  assert.deepEqual(replayMobileViatorPlacement({...first.trip,brief:{...first.trip.brief,itineraryIdeas:[]}},retry,receipt),{outcome:"conflict",reason:"superseded"});
  first.trip.brief.itineraryIdeas = [{...first.idea,dayPart:"morning"}];
  assert.deepEqual(replayMobileViatorPlacement(first.trip,retry,receipt),{outcome:"conflict",reason:"superseded"});
  first.trip.planItems = [];
  assert.deepEqual(replayMobileViatorPlacement(first.trip,retry,receipt),{outcome:"conflict",reason:"day-changed"});
});


test("a saved unscheduled product keeps its stable identity, while original operation markers never travel with a copy", () => {
  const {trip,input,day} = fixture();
  trip.brief.itineraryIdeas = [{ id:"older-saved-choice",stopId:day.stopId,placeId:"viator:91324P2",title:"Museum visit",
    category:"activity",source:"live-provider-inventory",reasons:[],provider:"viator",providerProductId:"91324P2" }];
  const planned = prepareMobileViatorPlacement(trip,input);
  if (planned.outcome!=="ready") throw new Error(planned.reason);
  assert.equal(planned.idea.id,"older-saved-choice");
  assert.equal(planned.trip.brief.itineraryIdeas?.length,1);
  assert.equal(planned.idea.dayId,day.id);
  const copied = withoutMobileViatorOperationMarkers(planned.trip);
  assert.equal(copied.brief.itineraryIdeas?.[0]?.id,planned.idea.id);
  assert.equal(copied.brief.itineraryIdeas?.[0]?.dayId,day.id);
  assert.ok(!JSON.stringify(copied).includes(operationId));
  assert.equal(planned.idea.mobilePlacementOperationId,operationId);
  const receipt = {operationId,intentDigest:digest,ideaId:planned.idea.id,productId:"91324P2"};
  assert.deepEqual(replayMobileViatorPlacement(copied,input,receipt),{outcome:"conflict",reason:"superseded"});
});
