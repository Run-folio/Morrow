package com.morrovia.android;

import java.nio.file.Files;
import java.nio.file.Path;
import org.json.JSONObject;

/** Feed actual local server replies to the same decoder and receipt check as the native picker. */
final class ActivityServerFixture {
 public static void main(String[] args)throws Exception{
  var fixture=new JSONObject(Files.readString(Path.of(args[0])));
  var input=fixture.getJSONObject("target");var body=fixture.getJSONObject("request");
  var target=new PersonalPlan.Target(input.getString("dayId"),input.getString("stopId"),input.getString("date"));
  String revision=input.getString("expectedRevision"),tripId=args[1];
  var picker=ActivityInventoryReadModel.from(fixture.getJSONObject("activity"),tripId,revision,target.dayId(),target.stopId(),target.date());
  var chosen=picker.activities().get(0);
  if(!chosen.canSelect()||chosen.image()==null||!chosen.selectionToken().equals(body.getString("selectionToken")))
   throw new AssertionError("Catalog display or verified selection mismatched");
  var command=MobileActivityAdd.request(body.getString("operationId"),revision,target,chosen.id(),chosen.title(),chosen.selectionToken());
  var receipt=MobileActivityAdd.ack(200,fixture.getJSONObject("ack"),command,tripId,fixture.getString("owner"),revision);
  var result=ItineraryReadModel.from(receipt.trip());
  var selected=result.days().stream().filter(day->day.targets().stream().anyMatch(place->target.equals(place.target()))).findFirst().orElseThrow();
  long items=selected.plans().stream().filter(plan->plan.title().equals(chosen.title())&&plan.part()==null).count();
  if(items!=1)throw new AssertionError("Confirmed activity did not render once on the saved day");
  System.out.println("PASS native Viator picker and canonical Itinerary decoder show the authorized listing and exact placement once.");
 }
}
