package com.morrovia.android;

import java.nio.file.Files;
import java.nio.file.Path;
import org.json.JSONObject;

/** The production projection from a disposable owner’s database is read by the native app model. */
final class RouteMapServerFixture {
 public static void main(String[] args)throws Exception{
  var map=RouteMapReadModel.from(new JSONObject(Files.readString(Path.of(args[0]))),args[1],args[2]);
  if(map.stops().size()!=3||map.legs().size()!=2||map.transport().legs().size()!=2)throw new AssertionError("Unexpected saved itinerary");
  var first=map.stops().get(0);var last=map.stops().get(2);
  if(first.id().equals(last.id())||!first.coordinates().equals(last.coordinates()))throw new AssertionError("Lost a repeated occurrence");
  for(int i=0;i<2;i++)if(!map.legs().get(i).id().equals(map.transport().legs().get(i).id()))throw new AssertionError("Map handoff uses a different leg");
  System.out.println("PASS native Route Map model reads the real owner snapshot, repeated stops and exact Transport handoff IDs.");
 }
}
