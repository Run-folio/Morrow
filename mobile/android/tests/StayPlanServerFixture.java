package com.morrovia.android;

import java.nio.file.Files;
import java.nio.file.Path;
import org.json.JSONObject;

final class StayPlanServerFixture {
 public static void main(String[] args)throws Exception{
  var fixture=new JSONObject(Files.readString(Path.of(args[0])));var visit=fixture.getJSONObject("scope");
  String rev=visit.getString("expectedRevision"),stop=visit.getString("stopId"),arrival=visit.getString("checkIn"),departure=visit.getString("checkOut");
  var model=StayChoicesReadModel.from(fixture.getJSONObject("choices"),args[1],rev,stop,arrival,departure,2);
  var commandJson=fixture.getJSONObject("command");
  var candidate=model.candidates().stream().filter(x->commandJson.optString("selectionToken").equals(x.selectionToken())).findFirst().orElseThrow();
  var command=MobileStayPlan.parse(commandJson.toString(),candidate.id(),candidate.name(),candidate.address(),candidate.coordinates().longitude(),candidate.coordinates().latitude());
  var proof=MobileStayPlan.ack(200,fixture.getJSONObject("ack"),command,args[1],fixture.getString("owner"),rev);
  if(!proof.proves(fixture.getString("owner"),args[1],command)||!candidate.name().equals(command.name()))throw new AssertionError("The saved map/list choice did not match");
  System.out.println("PASS actual mapped-stays snapshot and receipt identify exactly the candidate highlighted on map and list.");
 }
}
