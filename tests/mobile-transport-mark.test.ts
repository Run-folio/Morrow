import assert from "node:assert/strict";
import test from "node:test";
import { itineraryTransportAgenda } from "../lib/easyt/itinerary-transport-agenda.ts";
import { createMobileTripDraft } from "../lib/easyt/mobile/trip-draft.ts";
import { mobileTransportMarkScope, prepareMobileTransportMark, readMobileTransportMarkInput, readMobileTransportMarkRequest, replayMobileTransportMark,
  mobileTransportMarkIntentDigest, type MobileTransportMarkInput } from "../lib/easyt/mobile/transport-mark.ts";
import { markTransportLegBooked, travellerTransportBookingForLeg, travellerTransportBookingMismatchForLeg, unmarkTransportBooking } from "../lib/easyt/transport-booking.ts";

const operationId="47cb80de-c1d1-4729-831d-dc258472cc4a";
function fixture() {
  const tokyo={name:"Tokyo",country:"Japan",canonicalPlaceId:"tokyo",coordinates:[139.6917,35.6895],nights:2};
  const kyoto={name:"Kyoto",country:"Japan",canonicalPlaceId:"kyoto",coordinates:[135.7681,35.0116],nights:2};
  const trip=createMobileTripDraft({id:"trip-363fc5f5-45c4-4c7d-87f8-cd974087d92f",startDate:"2027-03-03",endDate:"2027-03-09",travellers:2,stops:[tokyo,kyoto,tokyo]});
  assert.ok(trip);
  const leg=trip.legs.find(l=>l.fromStopId===trip.stops[0]!.id&&l.toStopId===trip.stops[1]!.id)!;
  assert.ok(leg);
  leg.mode="train";leg.provider="rail";leg.routeMetadata={};leg.segments=undefined;
  const item=()=>itineraryTransportAgenda(trip).find(a=>a.leg.id===leg.id)!;
  const input:MobileTransportMarkInput={operationId,expectedRevision:trip.updatedAt,legId:leg.id,mode:"train",
    fromEndpointId:leg.fromStopId,toEndpointId:leg.toStopId,departureDate:trip.stops[0]!.departureDate!};
  return {trip,leg,input,item};
}
test("only exact command shape with lowercase UUIDv4 and actual local date is accepted",()=>{
  const {input}=fixture();
  assert.deepEqual(readMobileTransportMarkInput(input),input);
  assert.equal(readMobileTransportMarkInput({...input,operationId:operationId.toUpperCase()}),null);
  assert.equal(readMobileTransportMarkInput({...input,operationId:"47cb80de-c1d1-1729-831d-dc258472cc4a"}),null);
  assert.equal(readMobileTransportMarkInput({...input,departureDate:"2027-02-30"}),null);
  assert.equal(readMobileTransportMarkInput({...input,providerConfirmation:"never accept"}),null);
});
test("marked-by-traveller appends one canonical booking, with no supplier confirmation or unrelated effects",()=>{
  const {trip,leg,input,item}=fixture();
  const scope=mobileTransportMarkScope(trip,item());
  assert.deepEqual(scope,{legId:leg.id,mode:"train",fromEndpointId:input.fromEndpointId,toEndpointId:input.toEndpointId,departureDate:input.departureDate});
  const previous={id:"hotel",type:"stay" as const,title:"Hotel",date:null,confirmation:"unchanged",url:null};
  trip.brief.bookings=[previous];
  const result=prepareMobileTransportMark(trip,input);
  if(result.outcome!=="ready")throw new Error(result.reason);
  assert.equal(result.booking.id,`transport-${leg.id}`);
  assert.equal(result.booking.travellerMarkedBooked,true);
  assert.equal(result.booking.mobileTransportDepartureDate,input.departureDate);
  assert.equal(result.booking.date,null);
  assert.equal(result.booking.confirmation,null);
  assert.equal(result.booking.url,null);
  assert.equal(result.trip.brief.bookings![0],previous);
  assert.equal(result.trip.planItems,trip.planItems);
  assert.equal(result.trip.legs,trip.legs);
});
test("uncertain date, private road and existing transport or duplicate IDs are read-only",()=>{
  const {trip,leg,input,item}=fixture();
  leg.mode="road";leg.provider="driving route";leg.routeMetadata={alternatives:["scheduled bus"]};
  assert.equal(mobileTransportMarkScope(trip,item()),null);
  leg.mode="train";leg.routeMetadata={transferImpact:{occursOvernight:true}};
  assert.equal(mobileTransportMarkScope(trip,item()),null);
  leg.routeMetadata={};
  trip.brief.bookings=[{id:`transport-${leg.id}`,type:"other",title:"not a transport record",date:null,confirmation:null,url:null}];
  assert.equal(mobileTransportMarkScope(trip,item()),null);
  trip.brief.bookings=[{id:"legacy-ambiguous",type:"transport",title:"Ticket retained for review",date:null,confirmation:"keep",url:null}];
  assert.equal(mobileTransportMarkScope(trip,item()),null);
  trip.brief.bookings=[];
  trip.stops[0]!.departureDate="2027-03-04";
  assert.equal(mobileTransportMarkScope(trip,item()),null);
  assert.equal(prepareMobileTransportMark(trip,input).outcome,"conflict");
});
test("exact receipt replay is read-only, and mobile mismatch is canonical after a date or mark change",()=>{
  const {trip,leg,input}=fixture();
  const result=prepareMobileTransportMark(trip,input);
  if(result.outcome!=="ready")throw new Error(result.reason);
  const receipt={operationId,intentDigest:mobileTransportMarkIntentDigest(input),effectDigest:result.effectDigest,bookingId:result.booking.id};
  assert.equal(replayMobileTransportMark(result.trip,input,receipt).outcome,"already-saved");
  assert.deepEqual(replayMobileTransportMark(result.trip,{...input,expectedRevision:"2000-01-01T00:00:00.000Z"},receipt),{outcome:"conflict",reason:"operation-conflict"});
  assert.equal(replayMobileTransportMark(unmarkTransportBooking(result.trip,result.booking.id),input,receipt).outcome,"conflict");
  const shifted=structuredClone(result.trip);
  shifted.stops[0]!.departureDate="2027-03-04";
  assert.equal(travellerTransportBookingForLeg(shifted,leg),null);
  assert.equal(travellerTransportBookingMismatchForLeg(shifted,leg)?.id,result.booking.id);
  assert.equal(replayMobileTransportMark(shifted,input,receipt).outcome,"conflict");
});


test("the request gate bounds stream bytes rather than trusting the stated length",async()=>{
  const {input}=fixture();
  const make=(body:BodyInit,media="application/json")=>new Request("https://staging.morrovia.com/",
    {method:"POST",headers:{"content-type":media},body});
  assert.deepEqual(await readMobileTransportMarkRequest(make(JSON.stringify(input))),input);
  assert.equal(await readMobileTransportMarkRequest(make(JSON.stringify(input),"text/plain")),null);
  assert.equal(await readMobileTransportMarkRequest(make(new Uint8Array([0xff]))),null);
  assert.equal(await readMobileTransportMarkRequest(make("x".repeat(4097))),"too-large");
});
test("an unrelated exact import does not block, and an explicitly sourced public coach can be marked",()=>{
  const {trip,leg,item}=fixture();
  const other=itineraryTransportAgenda(trip).find(candidate=>candidate.leg.id!==leg.id && candidate.from.name && candidate.to.name)!;
  assert.ok(other);
  trip.brief.bookings=[{id:`transport-${other.leg.id}`,type:"transport",title:"A different transfer",date:other.date,confirmation:"retained",url:null}];
  leg.mode="road";leg.provider="Regional coach service";
  assert.equal(mobileTransportMarkScope(trip,item())?.mode,"road");
  leg.provider="private airport shuttle";
  assert.equal(mobileTransportMarkScope(trip,item()),null);
});
test("older undated manual marks still follow the existing binding semantics",()=>{
  const {trip,leg}=fixture();
  const marked=markTransportLegBooked(trip,leg.id);
  marked.stops[0]!.departureDate="2027-03-04";
  assert.equal(travellerTransportBookingForLeg(marked,leg)?.id,`transport-${leg.id}`);
  assert.equal(travellerTransportBookingMismatchForLeg(marked,leg),null);
});
