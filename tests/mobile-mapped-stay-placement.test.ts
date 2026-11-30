import assert from "node:assert/strict";
import test from "node:test";
import type { JourneyLocalPlace } from "../lib/easyt/local-place.ts";
import { mappedPlacePinId } from "../lib/easyt/map-place-itinerary.ts";
import { createMobileTripDraft } from "../lib/easyt/mobile/trip-draft.ts";
import { canPlanMobileStay, prepareMobileStay, replayMobileStay, withoutMobileStayMarkers, type MobileStayPlan } from "../lib/easyt/mobile/stay-placement.ts";

const operationId = "e4ca5ad3-e233-48aa-b06f-761ef8b09ff1";
const digest = "a".repeat(64);
function fixture() {
  const tokyo = {name:"Tokyo",country:"Japan",canonicalPlaceId:"tokyo",coordinates:[139.6917,35.6895],nights:2};
  const kyoto = {name:"Kyoto",country:"Japan",canonicalPlaceId:"kyoto",coordinates:[135.7681,35.0116],nights:2};
  const trip = createMobileTripDraft({id:"trip-363fc5f5-45c4-4c7d-87f8-cd974087d92f",startDate:"2027-03-03",endDate:"2027-03-09",travellers:2,stops:[tokyo,kyoto,tokyo]});
  assert.ok(trip);
  const stop = trip.stops.at(-1)!;
  const place: JourneyLocalPlace = {id:"mapped-hotel-a",name:"Hotel One",address:"1 Sample Street, Tokyo",category:"stay",
    coordinates:[139.6917,35.6895],mapsUrl:"",provider:"openstreetmap"};
  const input: MobileStayPlan = {operationId,intentDigest:digest,expectedRevision:trip.updatedAt,stopId:stop.id,
    checkIn:stop.arrivalDate!,checkOut:stop.departureDate!,travellers:trip.travellers,place};
  return {trip,input,place,stop};
}
test("only plans the exact saved stay and boundary pin; no booking, URL, notes or other stop change",() => {
  const {trip,input,place,stop}=fixture();
  const original=JSON.stringify(trip);
  assert.equal(canPlanMobileStay(trip,input),true);
  const prepared=prepareMobileStay(trip,input);
  if(prepared.outcome!=="ready")throw new Error(prepared.reason);
  assert.equal(prepared.stay.id,`stay-${stop.id}`);
  assert.equal(prepared.stay.mobileStayOperationId,operationId);
  assert.equal(prepared.stay.title,place.name);
  assert.equal(prepared.stay.location,place.address);
  assert.equal(prepared.stay.confirmation,null);
  assert.equal(prepared.stay.url,null);
  assert.equal(prepared.stay.mobileStayBinding.checkOut,input.checkOut);
  assert.equal(prepared.pin.category,"stay");
  assert.equal(prepared.pin.id,prepared.stay.mobileStayBinding.pinId);
  assert.equal(prepared.trip.planItems,trip.planItems);
  assert.equal(prepared.trip.stops,trip.stops);
  assert.equal(JSON.stringify(trip),original);
});
test("confirmed/manual/imported records and ambiguous same-city legacy matches cannot be replaced",()=>{
  const {trip,input,place,stop}=fixture();
  assert.deepEqual(prepareMobileStay(trip,{...input,place:{...place,provider:"google-places"}}),{outcome:"conflict",reason:"invalid-selection"});
  const booking={id:`stay-${stop.id}`,type:"stay" as const,title:"Hotel Already Selected",date:input.checkIn,url:null,confirmation:null};
  const imported={candidateId:"candidate",fingerprint:"fingerprint",sources:["calendar" as const],provider:null,endDate:null,location:null,confidence:"high" as const};
  for(const record of [booking,{...booking,confirmation:"PRIVATE"},{...booking,url:"https://example.invalid"},{...booking,importDetails:imported},
      {...booking,id:"legacy",date:null,title:"Old stay in Tokyo"}]){
    trip.brief.bookings=[record];
    assert.equal(canPlanMobileStay(trip,input),false);
    assert.equal(prepareMobileStay(trip,input).outcome,"conflict");
  }
  trip.brief.bookings=[{...booking,id:`stay-${trip.stops[0]!.id}`,date:trip.stops[0]!.arrivalDate}];
  assert.equal(canPlanMobileStay(trip,input),true,"equal city name at another exact occurrence is separate");
  trip.brief.mapPins=[{id:"loose-stay",title:place.name,latitude:35,longitude:139,category:"stay",
    dayNumber:trip.planItems.find(row=>row.stopId===stop.id)!.dayNumber}];
  assert.equal(canPlanMobileStay(trip,input),false);
});
test("replay proves unchanged stay and pin, and another verified operation may replace only within same visit",()=>{
  const {trip,input,place}=fixture();
  const first=prepareMobileStay(trip,input);
  if(first.outcome!=="ready")throw new Error(first.reason);
  const receipt={operationId,intentDigest:digest,stayId:first.stay.id,pinId:first.pin.id,effectDigest:first.effectDigest};
  const later={...input,place:null};
  assert.equal(replayMobileStay(first.trip,later,receipt).outcome,"already-saved");
  assert.deepEqual(replayMobileStay(first.trip,{...later,intentDigest:"b".repeat(64)},receipt),{outcome:"conflict",reason:"operation-conflict"});
  const replace={...input,operationId:"47cb80de-c1d1-4729-831d-dc258472cc4a",place:{...place,id:"mapped-hotel-b",name:"Hotel Two"}};
  assert.equal(prepareMobileStay(first.trip,replace).outcome,"conflict","marker alone is not proof to replace");
  const second=prepareMobileStay(first.trip,replace,receipt);
  if(second.outcome!=="ready")throw new Error(second.reason);
  assert.equal(second.stay.title,"Hotel Two");
  assert.equal(second.trip.brief.bookings?.length,1);
  assert.equal(second.trip.brief.mapPins?.length,1);
  assert.deepEqual(replayMobileStay(second.trip,later,receipt),{outcome:"conflict",reason:"superseded"});
  assert.deepEqual(replayMobileStay(first.trip,{...later,checkOut:"2027-03-12"},receipt),{outcome:"conflict",reason:"stay-changed"});
  assert.doesNotMatch(JSON.stringify(withoutMobileStayMarkers(first.trip)),/mobileStayOperationId|mobileStayBinding/);
});


test("keeps a same-ID unrelated pin and never crosses archived, stale, or shared arrival state",()=>{
  const {trip,input,place,stop}=fixture();
  const first=trip.planItems.find(row=>row.stopId===stop.id && row.date===input.checkIn)!;
  const pinId=mappedPlacePinId(first.dayNumber,"stay",place);
  trip.brief.mapPins=[{id:pinId,title:"Unrelated marker",dayNumber:1,longitude:139,latitude:35,category:"restaurant"}];
  assert.deepEqual(prepareMobileStay(trip,input),{outcome:"conflict",reason:"pin-conflict"});
  assert.equal(trip.brief.mapPins[0]!.title,"Unrelated marker");
  trip.brief.mapPins=[];
  trip.status="archived";
  assert.equal(canPlanMobileStay(trip,input),false);
  trip.status="planned";
  assert.equal(canPlanMobileStay(trip,{...input,expectedRevision:"2000-01-01T00:00:00.000Z"}),false);
  trip.planItems.push({...first,id:"ambiguous-other-arrival",stopId:trip.stops[0]!.id});
  assert.equal(canPlanMobileStay(trip,input),false);
});
