package com.morrovia.android;

import java.util.Arrays;
import java.util.List;

final class RouteMapInteractionTest {
 private static final RouteMapInteraction.Scope BASE=scope("owner_1","trip-a","2026-11-29T19:00:00.000Z"),
   NEXT=scope("owner_1","trip-a","2026-11-29T19:00:00.001Z");
 private static final RouteMapInteraction.Leg LEG=leg("leg-2","tokyo-first","osaka","train","2027-03-05"),
   REPEAT=leg("leg-4","tokyo-return","osaka","train","2027-03-07");
 private static int checks;
 private static RouteMapInteraction.Scope scope(String owner,String trip,String rev){return new RouteMapInteraction.Scope(owner,trip,rev);}
 private static RouteMapInteraction.Leg leg(String id,String from,String to,String mode,String date){return new RouteMapInteraction.Leg(id,from,to,mode,date);}
 private static void expect(boolean works,String why){if(!works)throw new AssertionError(why);checks++;}
 private static void fitted(RouteMapInteraction.Saved saved,RouteMapInteraction.Scope scope,String why){
  expect(java.util.Objects.equals(saved.scope(),scope)&&saved.leg()==null&&!saved.stopsOpen()&&saved.viewport().isFitted(),why);
 }
 public static void main(String[] ignored){
  var fit=BasicRouteMapViewport.fitted();
  var moved=fit.zoomAt(2,100,75,400,300).panBy(25,8,400,300);
  expect(!moved.isFitted(),"fixture zoomed and panned");
  var old=new RouteMapInteraction.Saved(BASE,LEG,true,moved);
  expect(RouteMapInteraction.restore(old,BASE,List.of(LEG,REPEAT)).equals(old),"same snapshot keeps viewport, sheet and exact leg");
  expect(RouteMapInteraction.restore(old,BASE,List.of(REPEAT,LEG)).equals(old),"leg identity, not result order");
  expect(RouteMapInteraction.restore(old,BASE,Arrays.asList(null,LEG,REPEAT)).equals(old),"unrelated missing row cannot change the known selection");
  fitted(RouteMapInteraction.restore(null,BASE,List.of(LEG)),BASE,"no prior state starts fitted");
  fitted(RouteMapInteraction.restore(old,NEXT,List.of(LEG)),NEXT,"ordinary next revision has no continuity rights");
  var otherOwner=scope("owner_2",BASE.tripId(),BASE.revision());
  fitted(RouteMapInteraction.restore(old,otherOwner,List.of(LEG)),otherOwner,"never carry owner state");
  var otherTrip=scope(BASE.owner(),"trip-b",BASE.revision());
  fitted(RouteMapInteraction.restore(old,otherTrip,List.of(LEG)),otherTrip,"never carry trip state");
  fitted(RouteMapInteraction.restore(old,null,List.of(LEG)),null,"absent current scope resets");
  fitted(RouteMapInteraction.restore(old,scope("owner_1","trip-a","2026-11-29T24:00:00Z"),List.of(LEG)),null,"noncanonical overflowing clock cannot anchor view");
  fitted(RouteMapInteraction.restore(old,scope("owner_1","trip-a","2026-02-29T12:00:00Z"),List.of(LEG)),null,"calendar-invalid revision cannot anchor view");
  fitted(RouteMapInteraction.restore(old,scope("owner_1","../trip-a",BASE.revision()),List.of(LEG)),null,"invalid trip identity cannot anchor view");
  fitted(RouteMapInteraction.restore(old,scope("owner_1\n",BASE.tripId(),BASE.revision()),List.of(LEG)),null,"invalid owner identity cannot anchor view");
  for(var candidates:Arrays.asList(
      List.of(REPEAT),List.of(LEG,LEG),List.of(LEG,leg(LEG.id(),LEG.fromId(),LEG.toId(),"ferry",LEG.date())),
      List.of(leg(LEG.id(),"tokyo-return",LEG.toId(),LEG.mode(),LEG.date())),
      List.of(leg(LEG.id(),LEG.toId(),LEG.fromId(),LEG.mode(),LEG.date())),
      List.of(leg(LEG.id(),LEG.fromId(),LEG.toId(),LEG.mode(),"2027-03-06")),
      List.of(leg(LEG.id(),LEG.fromId(),LEG.toId(),LEG.mode(),null)))){
   var restored=RouteMapInteraction.restore(old,BASE,candidates);
   expect(restored.leg()==null&&restored.viewport().equals(moved)&&restored.stopsOpen(),"only exact unambiguous leg survives, not matching ID alone");
  }
  expect(RouteMapInteraction.restore(old,BASE,null).leg()==null,"missing current leg evidence clears selection");
  var noDate=leg("leg-uncertain","tokyo-first","osaka","unknown",null);
  expect(RouteMapInteraction.restore(new RouteMapInteraction.Saved(BASE,noDate,false,moved),BASE,List.of(noDate)).leg().equals(noDate),"undated read-only map leg can be inspected on same snapshot");
  var invalidDate=leg("leg-bad","tokyo-first","osaka","train","2027-02-30");
  expect(RouteMapInteraction.restore(new RouteMapInteraction.Saved(BASE,invalidDate,false,moved),BASE,List.of(invalidDate)).leg()==null,"calendar-invalid leg is sanitized");
  var badEndpoint=leg("leg-bad","osaka","osaka","train","2027-03-05");
  expect(RouteMapInteraction.restore(new RouteMapInteraction.Saved(BASE,badEndpoint,false,moved),BASE,List.of(badEndpoint)).leg()==null,"self-loop is not a view target");
  expect(RouteMapInteraction.restore(new RouteMapInteraction.Saved(BASE,LEG,true,null),BASE,List.of(LEG)).viewport().isFitted(),"missing viewport fits without removing exact selection");

  var confirmed=RouteMapInteraction.carryConfirmedLeg(old,NEXT,LEG);
  expect(confirmed!=null&&confirmed.scope().equals(NEXT)&&confirmed.leg().equals(LEG)&&confirmed.viewport().isFitted()&&!confirmed.stopsOpen(),"only proved later acknowledgement carries leg; viewport and sheet reset");
  expect(RouteMapInteraction.carryConfirmedLeg(old,BASE,LEG)==null,"same revision is not a later canonical acknowledgement");
  expect(RouteMapInteraction.carryConfirmedLeg(old,scope(BASE.owner(),BASE.tripId(),"2026-11-29T19:00:00Z"),LEG)==null,"equivalent timestamp in a different spelling is not later");
  expect(RouteMapInteraction.carryConfirmedLeg(old,scope(BASE.owner(),BASE.tripId(),"2026-11-29T18:00:00Z"),LEG)==null,"earlier ack ignored");
  expect(RouteMapInteraction.carryConfirmedLeg(old,otherOwner,LEG)==null,"owner swap never carries");
  expect(RouteMapInteraction.carryConfirmedLeg(old,otherTrip,LEG)==null,"trip swap never carries");
  expect(RouteMapInteraction.carryConfirmedLeg(old,NEXT,REPEAT)==null,"another occurrence does not carry");
  expect(RouteMapInteraction.carryConfirmedLeg(old,NEXT,leg(LEG.id(),LEG.fromId(),LEG.toId(),"train","2027-03-06"))==null,"changed command date does not carry");
  expect(RouteMapInteraction.carryConfirmedLeg(new RouteMapInteraction.Saved(BASE,noDate,false,moved),NEXT,noDate)==null,"undated marker is never a validated booking-mark command");
  expect(RouteMapInteraction.carryConfirmedLeg(new RouteMapInteraction.Saved(BASE,null,false,moved),NEXT,LEG)==null,"proof cannot invent an old selection");
  expect(RouteMapInteraction.carryConfirmedLeg(null,NEXT,LEG)==null&&RouteMapInteraction.carryConfirmedLeg(old,null,LEG)==null,"missing ack context fails safely");
  System.out.println(checks+" native route-map interaction scope, selection and viewport checks passed.");
 }
}
