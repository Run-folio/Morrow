package com.morrovia.android;

import java.net.URI;

final class OwnerTripsGuardTest {
 private static void check(boolean pass,String caseName){if(!pass)throw new AssertionError(caseName);}
 public static void main(String[] args){
  String r="2026-11-28T13:30:00.000Z",next="2026-11-28T13:30:00.001Z";
  URI host=URI.create("https://staging.morrovia.com");
  String cookie="__Secure-better-auth.session_token=test; Path=/; HttpOnly; Secure";
  var a=MorroviaApi.Session.fromServerCookie(host,cookie,"owner-a");
  var b=MorroviaApi.Session.fromServerCookie(host,cookie,"owner-b");
  var restartedA=MorroviaApi.Session.fromServerCookie(host,cookie,"owner-a");
  check(OwnerTrips.Guard.canUse(1,1,a,a),"same foreground session");
  check(!OwnerTrips.Guard.canUse(1,2,a,a),"stale request after pause");
  check(!OwnerTrips.Guard.canUse(1,1,a,b),"account switch");
  check(!OwnerTrips.Guard.canUse(1,1,a,restartedA),"new session for same owner cannot adopt old ack");
  check(!OwnerTrips.Guard.canUse(1,1,a,null),"no verified foreground account");
  check(OwnerTrips.Guard.canPromote(null,"owner-a"),"fresh explicit promotion");
  check(OwnerTrips.Guard.canPromote("owner-a","owner-a"),"same-account exact retry");
  check(!OwnerTrips.Guard.canPromote("owner-a","owner-b"),"unconfirmed save cannot cross accounts");
  check(OwnerTrips.Guard.matches("trip-1",r,"owner-a","trip-1","owner-a"),"valid canonical identity");
  check(!OwnerTrips.Guard.matches("trip-2",r,"owner-a","trip-1","owner-a"),"different trip ack");
  check(!OwnerTrips.Guard.matches("trip-1",r,"owner-b",null,"owner-a"),"different owner in list");
  check(!OwnerTrips.Guard.matches("trip-1","not-a-date","owner-a","trip-1","owner-a"),"malformed revision");
  check(OwnerTrips.Guard.confirmed(r,next,"New title","New title"),"revision advanced with title");
  check(!OwnerTrips.Guard.confirmed(r,r,"New title","New title"),"unadvanced revision");
  check(!OwnerTrips.Guard.confirmed(r,next,"New title","Old title"),"server response doesn't acknowledge edit");
  System.out.println("15 native owner-trip guard checks passed.");
 }
}
