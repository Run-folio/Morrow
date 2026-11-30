package com.morrovia.android;
public final class ApiContractTest {
 public static void main(String[] args) {
  check(ApiContract.placeSearch("São Paulo & Rio").equals("/api/journey-geocode?place=S%C3%A3o+Paulo+%26+Rio&candidates=1&mode=autocomplete"),"place search safely encodes user input");
  check(ApiContract.tripDraft().equals("/api/mobile/v1/trips/draft"),"matches canonical trip draft endpoint");
  check(ApiContract.trip("trip-a_b").equals("/api/easyt/trips/trip-a_b"),"owner trip route");
  check(ApiContract.promote("trip-a_b").endsWith("/promote"),"new local drafts enter insert-only promotion");
  check(ApiContract.usesExpectedOwner("PUT",ApiContract.trip("trip-a_b")),"owner update requires owner header");
  check(ApiContract.usesExpectedOwner("POST",ApiContract.promote("trip-a_b")),"promotion requires owner header");
  check(!ApiContract.usesExpectedOwner("GET",ApiContract.trip("trip-a_b")),"read does not fabricate owner state");
  check(ApiContract.tripRouteMap("trip-a_b").equals("/api/mobile/v1/trips/trip-a_b/route-map"),"versioned native map path");
  check(ApiContract.usesExpectedOwner("GET",ApiContract.tripRouteMap("trip-a_b")),"Map requires the current owner");
  check(ApiContract.tripStays("trip-a_b").equals("/api/mobile/v1/trips/trip-a_b/stays"),"private saved stay projection");
  check(ApiContract.usesExpectedOwner("GET",ApiContract.tripStays("trip-a_b")),"Stays requires current owner");
  check(ApiContract.usesExpectedOwner("POST",ApiContract.activityInventory("trip-a_b")),"private listing scope");
  check(ApiContract.usesExpectedOwner("POST",ApiContract.addActivity("trip-a_b","day:2")),"exact activity mutation scope");
  check(ApiContract.markTransport("trip-a_b").equals("/api/mobile/v1/trips/trip-a_b/transport/mark"),"private traveller-mark command");
  check(ApiContract.usesExpectedOwner("POST",ApiContract.markTransport("trip-a_b")),"traveller mark requires the active owner");
  check(!ApiContract.usesExpectedOwner("GET",ApiContract.markTransport("trip-a_b")),"traveller mark is never sent via GET");
  try {ApiContract.addActivity("trip-a_b","../elsewhere");throw new AssertionError("reject alternate path");}catch(IllegalArgumentException expected){}
  try { ApiContract.trip("../../profile"); throw new AssertionError("invalid trip ID must be rejected"); }
  catch(IllegalArgumentException expected){}
  System.out.println("18 Android API contract checks passed.");
 }
 static void check(boolean ok,String msg){ if(!ok)throw new AssertionError(msg); }
}
