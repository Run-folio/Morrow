import assert from "node:assert/strict";
import test from "node:test";
import { projectMobileStays } from "../lib/easyt/mobile/stays.ts";
import { projectMobileOverview } from "../lib/easyt/mobile/overview.ts";
import { createMobileTripDraft } from "../lib/easyt/mobile/trip-draft.ts";
import type { TripBooking } from "../lib/easyt/trip.ts";

function fixture(){
 const tokyo={name:"Tokyo",country:"Japan",canonicalPlaceId:"tokyo",coordinates:[139.6917,35.6895],nights:2};
 const kyoto={name:"Kyoto",country:"Japan",canonicalPlaceId:"kyoto",coordinates:[135.7681,35.0116],nights:2};
 const trip=createMobileTripDraft({id:"trip-363fc5f5-45c4-4c7d-87f8-cd974087d92f",startDate:"2027-03-03",endDate:"2027-03-09",travellers:2,stops:[tokyo,kyoto,tokyo]});
 assert.ok(trip);
 return trip;
}
const sample=(overrides:Partial<TripBooking>={}):TripBooking=>({id:"unlinked-stay",title:"Legacy Tokyo lodge",type:"stay",date:"2027-03-03",confirmation:null,url:null,...overrides});

test("exact stay belongs only to its saved repeated stop; legacy names/date matches stay unlinked",()=>{
 const trip=fixture();const last=trip.stops[2]!;
 trip.brief.bookings=[sample(),sample({id:`stay-${last.id}`,title:"Second Tokyo stay",date:last.arrivalDate,confirmation:"SECRET CODE",location:"East entrance",url:"https://example.invalid/secret",notes:["PRIVATE NOTE"]})];
 const before=JSON.stringify(trip),result=projectMobileStays(trip);
 assert.deepEqual(result.stops.map(x=>[x.id,x.name,x.order]),trip.stops.map((stop,index)=>[stop.id,stop.name,index+1]));
 assert.equal(result.stops[0]!.stay,null);
 assert.deepEqual(result.stops[2]!.stay,{name:"Second Tokyo stay",location:"East entrance",recordedBookingDetails:true,dateNeedsReview:false});
 assert.equal(result.unmatchedStayCount,1);
 assert.deepEqual(projectMobileOverview(trip).progress.stays,{current:1,total:3});
 assert.doesNotMatch(JSON.stringify(result),/SECRET|PRIVATE|example.invalid|ownerId/);
 assert.equal(JSON.stringify(trip),before);
});

test("changed trip dates do not make an existing selection a booking for the new dates",()=>{
 const trip=fixture();const stop=trip.stops[0]!;
 trip.brief.bookings=[sample({id:`stay-${stop.id}`,title:"Tokyo stay",date:"2026-01-01",confirmation:"saved detail"})];
 const result=projectMobileStays(trip).stops[0]!;
 assert.equal(result.checkIn,stop.arrivalDate);
 assert.equal(result.stay?.dateNeedsReview,true);
 assert.equal(result.needsReview,true);
});

test("overlapping or inconsistent dates are hidden as unresolved; zero-night stays are not overnight",()=>{
 const trip=fixture();
 trip.stops[1]!.arrivalDate=trip.stops[0]!.arrivalDate;
 trip.stops[1]!.departureDate=trip.stops[0]!.departureDate;
 trip.stops[2]!.nights=0;
 const result=projectMobileStays(trip);
 assert.deepEqual(result.stops.map(stop=>[stop.checkIn,stop.checkOut,stop.needsReview]),[[null,null,true],[null,null,true]]);
});

test("duplicate same-id booking rows remain unmatched and unsupported flags cannot imply a selection",()=>{
 const trip=fixture();const stop=trip.stops[0]!;
 trip.brief.bookings=[sample({id:`stay-${stop.id}`}),sample({id:`stay-${stop.id}`,title:"Uncertain alternative"}),sample({type:"transport"})];
 const result=projectMobileStays(trip);
 assert.equal(result.stops[0]!.stay,null);assert.equal(result.stops[0]!.needsReview,true);assert.equal(result.unmatchedStayCount,2);
 assert.equal(projectMobileOverview(trip).progress.stays.current,0);
});
