package com.morrovia.android;

import org.json.JSONObject;
import java.nio.file.Files;
import java.nio.file.Path;

/** Exercise the shipped decoder and exact acknowledgement against the real local repository result. */
final class TransportMarkServerFixture {
 public static void main(String[] args)throws Exception{
  var data=new JSONObject(Files.readString(Path.of(args[0])));
  var command=MobileTransportMark.parse(data.getJSONObject("command").toString());
  var scope=command.scope();
  var map=RouteMapReadModel.from(data.getJSONObject("map"),args[1],scope.revision());
  var pin=map.legs().stream().filter(l->l.id().equals(scope.legId())).findFirst().orElseThrow();
  var before=map.transport().legs().stream().filter(l->l.id().equals(pin.id())).findFirst().orElseThrow();
  if(!before.canMark()||!scope.fromEndpointId().equals(before.fromId())||!scope.toEndpointId().equals(before.toId())||!scope.departureDate().equals(before.date()))
   throw new AssertionError("Map selection did not preserve the scoped connection");
  var ack=MobileTransportMark.ack(200,data.getJSONObject("ack"),command,args[1],data.getString("owner"),scope.revision());
  var after=TransportReadModel.from(data.getJSONObject("transport")).legs().stream().filter(l->l.id().equals(pin.id())).findFirst().orElseThrow();
  if(!"marked-by-you".equals(after.bookingState())||after.canMark()||!ack.proves(data.getString("owner"),args[1],command))
   throw new AssertionError("Authoritative booking mark could not be reopened");
  var reopened=RouteMapReadModel.from(data.getJSONObject("reopenedMap"),args[1],ack.trip().getString("updatedAt"));
  var originalScope=new RouteMapInteraction.Scope(data.getString("owner"),args[1],scope.revision());
  var newScope=new RouteMapInteraction.Scope(data.getString("owner"),args[1],reopened.revision());
  var originalLeg=new RouteMapInteraction.Leg(pin.id(),pin.fromId(),pin.toId(),before.mode(),before.date());
  var camera=BasicRouteMapViewport.fitted().zoomAt(2,100,180,340,380);
  var saved=new RouteMapInteraction.Saved(originalScope,originalLeg,false,camera);
  var carried=RouteMapInteraction.carryConfirmedLeg(saved,newScope,originalLeg);
  var current=reopened.legs().stream().map(l->{
   var detail=reopened.transport().legs().stream().filter(row->row.id().equals(l.id())).findFirst().orElseThrow();
   return new RouteMapInteraction.Leg(l.id(),l.fromId(),l.toId(),detail.mode(),detail.date());
  }).toList();
  var restored=RouteMapInteraction.restore(carried,newScope,current);
  if(restored==null||!originalLeg.equals(restored.leg())||!restored.viewport().isFitted())
   throw new AssertionError("Return from the verified mark did not keep only its exact selected leg");
  System.out.println("PASS native Map selection, declaration acknowledgement and reopened Transport share the exact connection.");
 }
}
