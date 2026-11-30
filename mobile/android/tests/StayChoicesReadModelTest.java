package com.morrovia.android;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class StayChoicesReadModelTest {
 private static final String TRIP="saved-trip",REV="2026-11-29T20:00:00.000Z",STOP="tokyo-first";
 private static final String IN="2027-03-08",OUT="2027-03-11";
 private static final String FIXTURE="""
  {"tripId":"saved-trip","revision":"2026-11-29T20:00:00.000Z","stopId":"tokyo-first",
   "checkIn":"2027-03-08","checkOut":"2027-03-11","travellers":2,"state":"ready","center":[139.7,35.6],
   "candidates":[{"id":"osm-way-106","name":"Test hotel","address":null,"coordinates":[139.71,35.61],"selectionToken":"test-opaque.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA"},
                 {"id":"photon-node-112","name":"Test hotel","address":"Test neighbourhood","coordinates":[139.72,35.62]}]}
  """;
 private static int checks;
 private interface Edit{void apply(JSONObject o)throws JSONException;}
 private static JSONObject doc()throws JSONException{return new JSONObject(FIXTURE);}
 private static JSONObject candidate(JSONObject o,int i)throws JSONException{return o.getJSONArray("candidates").getJSONObject(i);}
 private static StayChoicesReadModel parse(JSONObject o)throws JSONException{return StayChoicesReadModel.from(o,TRIP,REV,STOP,IN,OUT);}
 private static void pass(boolean p,String why){if(!p)throw new AssertionError(why);checks++;}
 private static void reject(String why,Edit edit)throws JSONException{
  var input=doc();edit.apply(input);
  try{parse(input);throw new AssertionError(why);}catch(JSONException expected){checks++;}
 }

 public static void main(String[] args)throws JSONException{
  var model=parse(doc());
  pass(model.travellers()==2&&"ready".equals(model.state())&&model.center().longitude()==139.7,"Actual search context preserved");
  var a=model.candidates().get(0);var b=model.candidates().get(1);
  pass(a.name().equals(b.name())&&!a.id().equals(b.id())&&model.candidate(a.id())==a&&model.candidate(b.id())==b,"Map/list identify real occurrence IDs, never display name");
  pass(a.address()==null&&a.selectionToken()!=null&&b.selectionToken()==null&&b.coordinates().latitude()==35.62,"No invented address, action authority or geography");
  pass(!model.toString().contains("test-opaque")&&!a.toString().contains("test-opaque"),"Opaque proofs are not in debugging strings");
  for(String state:new String[]{"empty","unavailable","identity-required","disabled"}){
   var noResults=doc().put("state",state).put("center",JSONObject.NULL).put("candidates",new JSONArray());
   var view=parse(noResults);
   pass(view.candidates().isEmpty()&&view.center()==null&&view.candidate(a.id())==null,"No fabricated or selectable results in "+state);
  }
  reject("Different saved trip accepted",o->o.put("tripId","other"));
  reject("Stale revision accepted",o->o.put("revision","2026-11-29T20:00:01.000Z"));
  reject("Different repeat occurrence accepted",o->o.put("stopId","tokyo-second"));
  reject("Changed check-in date accepted",o->o.put("checkIn","2027-03-09"));
  reject("Changed check-out date accepted",o->o.put("checkOut","2027-03-10"));
  reject("Missing center interpreted as null",o->o.remove("center"));
  reject("Numeric party coerced",o->o.put("travellers","2"));
  reject("Unsupported party size",o->o.put("travellers",17));
  reject("Out of bounds party size",o->o.put("travellers",0));
  reject("Duplicate type-qualified map identity",o->candidate(o,1).put("id",candidate(o,0).getString("id")));
  reject("Missing candidate geography",o->candidate(o,0).put("coordinates",JSONObject.NULL));
  reject("Candidate outside longitude/latitude limits",o->candidate(o,0).put("coordinates",new JSONArray().put(35.6).put(139.7)));
  reject("Reported center outside longitude/latitude limits",o->o.put("center",new JSONArray().put(181).put(35.6)));
  reject("Numeric geography coerced",o->candidate(o,0).put("coordinates",new JSONArray().put("139.6").put(35.6)));
  reject("Unknown transport/search state",o->o.put("state","partially-booked"));
  reject("Unavailable response is not allowed to offer candidates",o->o.put("state","unavailable"));
  reject("Ready response cannot omit central geography",o->o.put("center",JSONObject.NULL));
  reject("Ready response cannot be empty",o->o.put("candidates",new JSONArray()));
  reject("Hidden data not passed through (image)",o->candidate(o,0).put("image","https://example.invalid"));
  reject("Hidden data not passed through (rate)",o->candidate(o,0).put("rate",200));
  reject("Hidden data not passed through (url)",o->candidate(o,0).put("url","https://example.invalid"));
  reject("Non-map source accepted",o->candidate(o,0).put("id","seller-106"));
  reject("Provider reference with a URL used as ID",o->candidate(o,0).put("id","https://example.invalid"));
  reject("Selection is not an outbound URL",o->candidate(o,0).put("selectionToken","https://example.invalid"));
  reject("Selection token exceeds scope",o->candidate(o,0).put("selectionToken","z".repeat(4100)+"."+"A".repeat(43)));
  reject("Malformed selection proof",o->candidate(o,0).put("selectionToken","unsigned"));
  reject("More than 8 results accepted",o->{var a1=o.getJSONArray("candidates");for(int i=0;i<7;i++)a1.put(new JSONObject(candidate(o,0).toString()).put("id","osm-node-"+(100+i)));});
  try{StayChoicesReadModel.from(doc(),TRIP,REV,STOP,IN,OUT,3);throw new AssertionError("Different saved party accepted");}
  catch(JSONException expected){checks++;}
  System.out.println(checks+" native Stay choices projection checks passed.");
 }
}
