import assert from "node:assert/strict";
import test from "node:test";
import { createMobileTripDraft } from "../lib/easyt/mobile/trip-draft.ts";
import { mobileStayScope, mintMobileStayChoice, projectMobileStayChoices, readMobileStayScope, verifyMobileStayChoice } from "../lib/easyt/mobile/stay-choices.ts";

function fixture(){
 const tokyo={name:"Tokyo",country:"Japan",canonicalPlaceId:"tokyo",coordinates:[139.6917,35.6895],nights:2};
 const kyoto={name:"Kyoto",country:"Japan",canonicalPlaceId:"kyoto",coordinates:[135.7681,35.0116],nights:2};
 const trip=createMobileTripDraft({id:"trip-363fc5f5-45c4-4c7d-87f8-cd974087d92f",startDate:"2027-03-03",endDate:"2027-03-09",travellers:2,stops:[tokyo,kyoto,tokyo]});
 assert.ok(trip);const stop=trip.stops[2]!;
 const input={expectedRevision:trip.updatedAt,stopId:stop.id,checkIn:stop.arrivalDate!,checkOut:stop.departureDate!};
 return {trip,stop,input};
}
const place={id:"123",name:"East Tokyo guesthouse",address:"East entrance",category:"guest_house",coordinates:[139.70,35.69],provider:"openstreetmap",availability:"check",mapsUrl:"https://example.invalid/handoff"};

test("mapped stay search is tied to the exact saved stop, date pair, and real party; caller cannot invent geography",()=>{
 const {trip,stop,input}=fixture();
 assert.deepEqual(readMobileStayScope(input),input);
 assert.equal(readMobileStayScope({...input,center:[0,0]}),null);
 assert.equal(mobileStayScope(trip,{...input,stopId:trip.stops[0]!.id}).status,"changed");
 const s=mobileStayScope(trip,input);assert.equal(s.status,"ready");
 if(s.status!=="ready")throw new Error("expected a verified saved stop");
 assert.deepEqual(s.center,[139.6917,35.6895]);assert.equal(s.travellers,2);
 stop.longitude=-70;assert.equal(mobileStayScope(trip,input).status,"identity-required");
});

test("map and list share only bounded unique attributed mapped candidates; no last-mile seller or Google fields",()=>{
 const valid=projectMobileStayChoices([place,{...place,id:"google-9",provider:"google-places"},{...place,id:"osm-9",coordinates:[135,35]},
  {...place,id:"osm-12"},{...place,id:"osm-12",name:"A second place"},{...place,id:"osm-13",provider:"booking-demand"},{...place,id:"osm-14",category:"construction"}],[139.69,35.68]);
 assert.deepEqual(valid,[{id:"osm-123",name:"East Tokyo guesthouse",address:"East entrance",coordinates:[139.70,35.69]}]);
 assert.doesNotMatch(JSON.stringify(valid),/availability|mapsUrl|inventory|example/);
});

test("one signed normalized candidate cannot be detached from the owned visit, date range, or party",()=>{
 const {trip,input}=fixture();const card=projectMobileStayChoices([place],[139.69,35.68])[0]!;
 const scope={...input,tripId:trip.id,ownerId:"owner-a",travellers:2};
 const now=Date.parse("2026-11-29T04:00:00.000Z"),secret="synthetic test key only";
 const token=mintMobileStayChoice(secret,scope,card,now);
 assert.ok(token);
 assert.equal(verifyMobileStayChoice(secret,scope,token,now)?.id,card.id);
 assert.equal(verifyMobileStayChoice(secret,{...scope,travellers:3},token,now),null);
 assert.equal(verifyMobileStayChoice(secret,{...scope,ownerId:"owner-b"},token,now),null);
 assert.equal(verifyMobileStayChoice(secret,{...scope,checkOut:"2027-03-10"},token,now),null);
 assert.equal(verifyMobileStayChoice(secret,scope,token,now+600_000),null);
});
