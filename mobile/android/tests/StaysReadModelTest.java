package com.morrovia.android;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class StaysReadModelTest {
 private static final String ID="test-trip",REV="2026-11-29T20:00:00.000Z";
 private static final String FIXTURE="""
  {
   "tripId":"test-trip","revision":"2026-11-29T20:00:00.000Z","unmatchedStayCount":2,
   "stops":[
    {"id":"tokyo-in","name":"Tokyo","order":1,"nights":2,"checkIn":"2028-02-28","checkOut":"2028-03-01",
     "stay":{"name":"Hotel on the first visit","location":null,"recordedBookingDetails":true,"dateNeedsReview":false},
     "needsReview":false,"savedReferenceCount":1},
    {"id":"tokyo-out","name":"Tokyo","order":2,"nights":1,"checkIn":"2028-03-06","checkOut":"2028-03-07",
     "stay":null,"needsReview":false,"savedReferenceCount":0},
    {"id":"kyoto-legacy","name":"Kyoto","order":3,"nights":null,"checkIn":null,"checkOut":null,
     "stay":{"name":"Saved exact-visit hotel","location":"Test neighbourhood","recordedBookingDetails":false,"dateNeedsReview":true},
     "needsReview":true,"savedReferenceCount":0},
    {"id":"osaka-date-range","name":"Osaka","order":4,"nights":null,"checkIn":"2028-03-10","checkOut":"2028-03-11",
     "stay":null,"needsReview":true,"savedReferenceCount":0}
   ]
  }
  """;
 private static int checks;
 private interface Edit{void apply(JSONObject doc)throws JSONException;}
 private static JSONObject doc()throws JSONException{return new JSONObject(FIXTURE);}
 private static JSONObject stop(JSONObject doc,int i)throws JSONException{return doc.getJSONArray("stops").getJSONObject(i);}
 private static JSONObject stay(JSONObject doc,int i)throws JSONException{return stop(doc,i).getJSONObject("stay");}
 private static StaysReadModel decode(JSONObject doc)throws JSONException{return StaysReadModel.from(doc,ID,REV);}
 private static void check(boolean pass,String why){if(!pass)throw new AssertionError(why);++checks;}
 private static void reject(String why,Edit edit)throws JSONException{
  var doc=doc();edit.apply(doc);
  try{decode(doc);throw new AssertionError(why);}catch(JSONException bounded){++checks;}
 }

 public static void main(String[] args)throws JSONException{
  var model=decode(doc());
  check(model.tripId().equals(ID)&&model.revision().equals(REV)&&model.unmatchedStayCount()==2,"Reads exact owner-scoped snapshot");
  var first=model.stops().get(0);var second=model.stops().get(1);var legacy=model.stops().get(2);var dateOnly=model.stops().get(3);
  check(first.name().equals(second.name())&&!first.id().equals(second.id())&&first.stay()!=null&&second.stay()==null,"Does not infer stay by repeated town name");
  check(first.nights()==2&&first.checkIn().equals("2028-02-28")&&first.checkOut().equals("2028-03-01")&&!first.needsReview(),"Explicit exclusive leap-year range");
  check(first.stay().location()==null&&first.savedReferenceCount()==1&&first.stay().recordedBookingDetails(),"References, recorded booking details and property location are distinct");
  check(legacy.nights()==null&&legacy.checkIn()==null&&legacy.checkOut()==null&&legacy.needsReview()&&legacy.stay().dateNeedsReview(),"Unresolved legacy recorded property remains visible but not ready");
  check(dateOnly.nights()==null&&dateOnly.checkIn()!=null&&dateOnly.needsReview(),"Legacy date-only candidate never invents nights");
  check(!legacy.stay().recordedBookingDetails(),"Do not equate a saved property with booked");
  check(decode(doc().put("stops",new JSONArray())).stops().isEmpty(),"No invented stays on an empty itinerary");
  try{model.stops().clear();throw new AssertionError("Mutable snapshot");}catch(UnsupportedOperationException expected){++checks;}
  reject("Foreign trip accepted",o->o.put("tripId","other"));
  reject("Stale revision accepted",o->o.put("revision","2026-11-29T20:00:01.000Z"));
  reject("Revision type coerced",o->o.put("revision",1));
  reject("Unmatched count was negative",o->o.put("unmatchedStayCount",-1));
  reject("Unmatched count string coerced",o->o.put("unmatchedStayCount","2"));
  reject("Duplicate stop occurrence accepted",o->stop(o,1).put("id","tokyo-in"));
  reject("Duplicate order accepted",o->stop(o,1).put("order",1));
  reject("Out of order projection silently reordered",o->{stop(o,0).put("order",2);stop(o,1).put("order",1);});
  reject("Occurrence identity padded",o->stop(o,1).put("id"," tokyo-out"));
  reject("Day trip presented as overnight stay",o->stop(o,0).put("nights",0));
  reject("Fractional nights accepted",o->stop(o,0).put("nights",1.5));
  reject("Missing side of date range accepted",o->stop(o,0).put("checkOut",JSONObject.NULL));
  reject("Non-ISO date was normalised",o->stop(o,0).put("checkIn","2028-2-28"));
  reject("Impossible date not rejected",o->stop(o,0).put("checkIn","2027-02-29"));
  reject("EOF date accepted as overnight",o->stop(o,0).put("checkOut","2028-02-28"));
  reject("Reversed date range accepted",o->stop(o,0).put("checkOut","2028-02-27"));
  reject("Missing range marked as ready",o->{stop(o,1).put("checkIn",JSONObject.NULL);stop(o,1).put("checkOut",JSONObject.NULL);});
  reject("Unknown nights marked as ready",o->stop(o,0).put("nights",JSONObject.NULL));
  var unresolved=doc();stop(unresolved,3).put("checkIn",JSONObject.NULL).put("checkOut",JSONObject.NULL);
  check(decode(unresolved).stops().get(3).needsReview(),"Ambiguous legacy candidate remains review-only with no attached stay or dates");
  reject("Known nights conflict with date range",o->stop(o,0).put("nights",1));
  reject("Missing nights permitted an unbounded date window",o->stop(o,3).put("checkOut","2099-12-30"));
  reject("Overlapping exposed stay dates accepted",o->stop(o,1).put("checkIn","2028-02-29").put("checkOut","2028-03-01"));
  reject("Stored stay date review does not propagate",o->stay(o,0).put("dateNeedsReview",true));
  reject("Unknown recorded stay dates not disclosed",o->stay(o,2).put("dateNeedsReview",false));
  reject("Market/booking provider passed through",o->stay(o,0).put("provider","example"));
  reject("Booking URL passed through",o->stay(o,0).put("url","https://example.invalid"));
  reject("Confirmation text passed through",o->stay(o,0).put("confirmation","never expected here"));
  reject("Private notes passed through",o->stop(o,0).put("notes","never expected here"));
  reject("Private property directory passed through",o->o.put("bookingRecords",new JSONArray()));
  reject("Object truthiness accepted as recorded details",o->stay(o,0).put("recordedBookingDetails","true"));
  reject("Unsigned reference count was negative",o->stop(o,0).put("savedReferenceCount",-1));
  reject("Location malformed",o->stay(o,0).put("location","Address\nother line"));
  System.out.println(checks+" native Stays projection checks passed.");
 }
}
