package com.morrovia.android;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class RouteMapReadModelTest {
 private static final String ID="trip-demo",REV="2026-11-29T12:00:00.000Z";
 private static final String FIXTURE="""
  {
   "tripId":"trip-demo","revision":"2026-11-29T12:00:00.000Z",
   "stops":[{"id":"tokyo-in","name":"Tokyo","coordinates":[139.7,35.7]},
            {"id":"hiroshima","name":"Hiroshima","coordinates":[132.5,34.4]},
            {"id":"tokyo-out","name":"Tokyo","coordinates":[139.7,35.7]},
            {"id":"unmapped","name":"Stop to confirm","coordinates":null}],
   "legs":[{"id":"out","fromId":"tokyo-in","toId":"hiroshima","marker":[136.8,35],
            "paths":[{"coordinates":[[139.7,35.7],[132.5,34.4]],"kind":"routed"}]},
           {"id":"back","fromId":"hiroshima","toId":"tokyo-out","marker":[136.8,35],
            "paths":[{"coordinates":[[132.5,34.4],[135,35]],"kind":"approximate"},
                     {"coordinates":[[135,35],[139.7,35.7]],"kind":"routed"}]}],
   "transport":{"tripId":"trip-demo","revision":"2026-11-29T12:00:00.000Z","unmatchedBookingCount":1,
     "legs":[{"id":"out","from":{"id":"tokyo-in","name":"Tokyo"},"to":{"id":"hiroshima","name":"Hiroshima"},"date":"2027-03-01",
              "mode":"train","modeLabel":"Rail","timing":"~4h","timingState":"check-timetable","bookingState":"not-booked"},
             {"id":"back","from":{"id":"hiroshima","name":"Hiroshima"},"to":{"id":"tokyo-out","name":"Tokyo"},"date":"2027-03-03",
              "mode":"train","modeLabel":"Rail","timing":"~4h","timingState":"check-timetable","bookingState":"not-booked"},
             {"id":"extra","from":{"id":"tokyo-out","name":"Tokyo"},"to":{"id":"unmapped","name":"Stop to confirm"},"date":null,
              "mode":"unknown","modeLabel":"Transfer needs checking","timing":null,"timingState":"needs-checking","bookingState":"not-applicable"}]}
  }
  """;
 interface Edit{void apply(JSONObject doc)throws JSONException;}
 private static JSONObject doc()throws JSONException{return new JSONObject(FIXTURE);}
 private static JSONArray stops(JSONObject obj)throws JSONException{return obj.getJSONArray("stops");}
 private static JSONArray legs(JSONObject obj)throws JSONException{return obj.getJSONArray("legs");}
 private static JSONArray paths(JSONObject obj)throws JSONException{return legs(obj).getJSONObject(0).getJSONArray("paths");}
 private static JSONObject transport(JSONObject obj)throws JSONException{return obj.getJSONObject("transport");}
 private static void check(boolean okay,String message){if(!okay)throw new AssertionError(message);}
 private static void reject(String message,Edit edit)throws JSONException{
  var candidate=doc();edit.apply(candidate);
  try{RouteMapReadModel.from(candidate,ID,REV);throw new AssertionError(message);}catch(JSONException expected){}
 }
 public static void main(String[] ignored)throws JSONException{
  var map=RouteMapReadModel.from(doc(),ID,REV);
  check(!map.orsAttribution(),"earlier snapshots don’t invent outside routing attribution");
  check(RouteMapReadModel.from(doc().put("orsAttribution",true),ID,REV).orsAttribution(),"an existing attribution requirement must survive");
  reject("non-boolean attribution",o->o.put("orsAttribution","true"));
  reject("null attribution",o->o.put("orsAttribution",JSONObject.NULL));
  check(map.tripId().equals(ID)&&map.revision().equals(REV),"same trip and revision");
  check(map.stops().size()==4&&map.stops().get(0).id().equals("tokyo-in")&&map.stops().get(3).coordinates()==null,"route order is unchanged and unknown position remains explicit");
  check(map.stops().get(0).coordinates().equals(map.stops().get(2).coordinates())&&!map.stops().get(0).id().equals(map.stops().get(2).id()),"same place can be visited twice");
  check(map.legs().get(1).toId().equals("tokyo-out")&&map.legs().get(1).paths().get(0).kind().equals("approximate"),"direction and explicit evidence survive");
  check(map.legs().get(0).marker().longitude()==136.8&&map.legs().get(1).paths().get(1).coordinates().size()==2,"points fully retained");
  check(map.transport().legs().size()==3&&map.transport().legs().get(0).mode().equals("train")&&map.transport().unmatchedBookingCount()==1,"reference the matching Transport evidence; do not invent a map leg");
  var empty=doc().put("stops",new JSONArray()).put("legs",new JSONArray());
  transport(empty).put("legs",new JSONArray());
  check(RouteMapReadModel.from(empty,ID,REV).legs().isEmpty(),"empty canonical route kept empty");
  reject("wrong trip",o->o.put("tripId","other"));
  reject("wrong revision",o->o.put("revision","2026-11-28T12:00:00.000Z"));
  reject("stale nested transport",o->transport(o).put("revision","2026-11-28T12:00:00.000Z"));
  reject("duplicate stop occurrence",o->stops(o).put(stops(o).getJSONObject(0)));
  reject("missing coordinate field",o->stops(o).getJSONObject(0).remove("coordinates"));
  reject("longitude outside bounds",o->stops(o).getJSONObject(0).put("coordinates",new JSONArray("[180.1,0]")));
  reject("latitude outside bounds",o->legs(o).getJSONObject(0).put("marker",new JSONArray("[0,-90.1]")));
  reject("malformed point",o->legs(o).getJSONObject(0).put("marker",new JSONArray("[1,2,3]")));
  reject("non-number point",o->legs(o).getJSONObject(0).put("marker",new JSONArray("[1,\"2\"]")));
  reject("duplicate leg",o->legs(o).put(legs(o).getJSONObject(0)));
  reject("unplottable endpoint",o->stops(o).getJSONObject(0).put("coordinates",JSONObject.NULL));
  reject("unknown stop",o->legs(o).getJSONObject(0).put("fromId","missing"));
  reject("self leg",o->legs(o).getJSONObject(0).put("toId","tokyo-in"));
  reject("no paths",o->legs(o).getJSONObject(0).put("paths",new JSONArray()));
  reject("single-point path",o->paths(o).getJSONObject(0).put("coordinates",new JSONArray("[[0,1]]")));
  reject("oversized path",o->{
   var many=new JSONArray();var point=new JSONArray("[0,0]");
   for(int i=0;i<2001;i++)many.put(point);
   paths(o).getJSONObject(0).put("coordinates",many);
  });
  reject("unsupported kind",o->paths(o).getJSONObject(0).put("kind","guess"));
  reject("missing matching transport leg",o->legs(o).getJSONObject(0).put("id","different"));
  reject("mismatched occurrence from same-name city",o->transport(o).getJSONArray("legs").getJSONObject(0).getJSONObject("from").put("id","tokyo-out"));
  reject("duplicate nested Transport leg",o->{var t=transport(o).getJSONArray("legs");t.put(t.getJSONObject(0));});
  System.out.println("PASS native route-map decoding: exact trip/revision and Transport identity, occurrence, bounds and explicit geometry.");
 }
}
