package com.morrovia.android;

import java.net.URI;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

final class ActivityInventoryReadModelTest {
 private static final String TRIP="trip-japan", REV="2026-11-29T12:00:00.000Z", DAY="day-5", STOP="kanazawa-out", DATE="2027-03-07";
 private static final String TOKEN="Zml4dHVyZQ."+"A".repeat(43);
 private interface Change{void act(JSONObject source)throws Exception;}
 private static JSONObject fixture()throws JSONException{
  return new JSONObject("""
   {"tripId":"trip-japan","revision":"2026-11-29T12:00:00.000Z","dayId":"day-5","stopId":"kanazawa-out","date":"2027-03-07",
   "availability":"not-checked","state":"ready","activities":[
      {"id":"test-1","source":"viator","title":"Gold Leaf Crafting","searchArea":"Kanazawa","description":"A guided class.",
       "image":"https://media.tacdn.com/media/photo.jpg","duration":{"fixedMinutes":61},
       "indicativePrice":{"amount":45.9,"currency":"GBP"},"rating":4.6,"reviewCount":11,"checkedAt":"2026-11-29T12:00:00.000Z"}]}
   """);
 }
 private static JSONObject item(JSONObject o)throws JSONException{return o.getJSONArray("activities").getJSONObject(0);}
 private static ActivityInventoryReadModel parse(JSONObject o)throws JSONException{return ActivityInventoryReadModel.from(o,TRIP,REV,DAY,STOP,DATE);}
 private static void check(boolean condition,String label){if(!condition)throw new AssertionError(label);}
 private static void deny(String label,Change change)throws Exception{
  var document=fixture();change.act(document);
  try{parse(document);throw new AssertionError(label);}catch(JSONException expected){}
 }
 public static void main(String[] ignored)throws Exception{
  var view=parse(fixture());var item=view.activities().get(0);
  check(view.dayId().equals(DAY)&&view.stopId().equals(STOP)&&view.availability().equals("not-checked"),"exact bound snapshot and unavailable date evidence");
  check(item.image().equals(URI.create("https://media.tacdn.com/media/photo.jpg"))&&!item.canSelect(),"a provider row alone is not permission to Add");
  check(item.duration().fixedMinutes()==61&&item.indicativePrice().currency().equals("GBP")&&item.reviewCount()==11,"optional data remains typed");
  var authorized=fixture();item(authorized).put("selectionToken",TOKEN);
  var choice=parse(authorized).activities().get(0);
  check(choice.canSelect()&&TOKEN.equals(choice.selectionToken())&&!choice.toString().contains(TOKEN),"opaque Add authority must not leak into diagnostics");
  for(String state:new String[]{"empty","incomplete","unavailable","identity-required"}){
   var zero=fixture().put("state",state).put("activities",new JSONArray());
   check(parse(zero).activities().isEmpty()&&parse(zero).state().equals(state),"a non-ready state never contains actions");
  }
  deny("same name at another occurrence",o->o.put("stopId","kanazawa-in"));
  deny("different revision",o->o.put("revision","2026-11-28T12:00:00.000Z"));
  deny("different date",o->o.put("date","2027-03-08"));
  deny("different day ID",o->o.put("dayId","day-6"));
  deny("unverified availability must never become stock",o->o.put("availability","available"));
  deny("non-ready rows",o->o.put("state","incomplete"));
  deny("missing Viator provenance",o->item(o).put("source","other"));
  deny("duplicate inventory IDs",o->o.getJSONArray("activities").put(item(o)));
  deny("forged boolean token",o->item(o).put("selectionToken",true));
  deny("bad token form",o->item(o).put("selectionToken","no-capability"));
  deny("rating query never coerces a string",o->item(o).put("rating","4.6"));
  deny("unsupported currency",o->item(o).getJSONObject("indicativePrice").put("currency","XYZ"));
  deny("wrong duration range",o->item(o).put("duration",new JSONObject().put("fromMinutes",40).put("toMinutes",20)));
  for(String unsafe:new String[]{"http://media.tacdn.com/photo.jpg","https://tacdn.com.evil.invalid/a.jpg","https://ta.invalid/a.jpg","https://example.com@media.tacdn.com/a.png","https://tacdn.com:8443/a.jpg","https://media.tacdn.com/a#fragment","https://cdn.tripadvisor.com/route-map.jpg"}){
   var external=fixture();item(external).put("image",unsafe);
   check(parse(external).activities().get(0).image()==null,"unreviewed image must never be requested: "+unsafe);
  }
  check(ActivityInventoryReadModel.reviewedImage("https://dynamic-media-cdn.tripadvisor.com/media/a.webp")!=null,"legitimate HTTPS image host");
  System.out.println("PASS native Viator activity snapshot identity, optional facts, selection capability and image allowlist.");
 }
}
