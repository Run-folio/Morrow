package com.morrovia.android;

import java.time.DateTimeException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Collection;
import java.util.Set;
import java.util.regex.Pattern;

/** Pure continuity policy. A map selection is a direction, mode and date in one exact owned snapshot. */
final class RouteMapInteraction {
 private static final Pattern OWNER=Pattern.compile("[A-Za-z0-9_-]{1,128}");
 private static final Pattern TRIP=Pattern.compile("[A-Za-z0-9_-]{1,100}");
 private static final Pattern UTC=Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,9})?Z");
 private static final Pattern DATE=Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");
 private static final Set<String> MARK_MODES=Set.of("flight","train","road","ferry");
 private static final Set<String> MAP_MODES=Set.of("flight","train","road","ferry","walk","mixed","unknown");

 record Scope(String owner,String tripId,String revision){
  @Override public String toString(){return "Private route map scope";}
 }
 record Leg(String id,String fromId,String toId,String mode,String date){
  @Override public String toString(){return "Saved map connection";}
 }
 record Saved(Scope scope,Leg leg,boolean stopsOpen,BasicRouteMapViewport.View viewport){
  @Override public String toString(){return "Route map interaction state";}
 }

 private RouteMapInteraction(){}

 /** Ordinary reads may restore UI only for the identical canonical response. */
 static Saved restore(Saved previous,Scope current,Collection<Leg> currentLegs){
  if(canonical(current)==null)return fitted(null);
  if(previous==null||!current.equals(previous.scope()))return fitted(current);
  Leg retained=matchingLeg(previous.leg(),currentLegs);
  var viewport=previous.viewport()==null?BasicRouteMapViewport.fitted():previous.viewport();
  return new Saved(current,retained,previous.stopsOpen(),viewport);
 }

 /** The controller calls this only after validating a real mark receipt. No proof, no revision adoption. */
 static Saved carryConfirmedLeg(Saved previous,Scope confirmed,Leg exactCommandLeg){
  if(previous==null||!valid(exactCommandLeg)||exactCommandLeg.date()==null||!MARK_MODES.contains(exactCommandLeg.mode())
       ||!exactCommandLeg.equals(previous.leg()))return null;
  var old=previous.scope();var prior=canonical(old);var after=canonical(confirmed);
  if(prior==null||after==null||!old.owner().equals(confirmed.owner())||!old.tripId().equals(confirmed.tripId())||!after.isAfter(prior))return null;
  return new Saved(confirmed,exactCommandLeg,false,BasicRouteMapViewport.fitted());
 }

 private static Saved fitted(Scope scope){return new Saved(scope,null,false,BasicRouteMapViewport.fitted());}
 private static Leg matchingLeg(Leg previous,Collection<Leg> current){
  if(!valid(previous)||current==null)return null;
  Leg found=null;
  for(var row:current){
   if(row==null||!previous.id().equals(row.id()))continue;
   if(found!=null||!previous.equals(row))return null;
   found=row;
  }
  return found;
 }

 private static Instant canonical(Scope scope){
  if(scope==null||!matches(OWNER,scope.owner())||!matches(TRIP,scope.tripId())||!matches(UTC,scope.revision()))return null;
  try{
   String raw=scope.revision();var parsed=LocalDateTime.parse(raw.substring(0,raw.length()-1));
   return parsed.getYear()>0?parsed.toInstant(ZoneOffset.UTC):null;
  }catch(DateTimeException malformed){return null;}
 }

 private static boolean valid(Leg leg){
  if(leg==null||!id(leg.id())||!id(leg.fromId())||!id(leg.toId())||leg.fromId().equals(leg.toId())||
      leg.mode()==null||!MAP_MODES.contains(leg.mode()))return false;
  if(leg.date()==null)return true; // An undated mapped connection remains inspectable, not markable.
  if(!matches(DATE,leg.date()))return false;
  try{return LocalDate.parse(leg.date()).getYear()>0;}catch(DateTimeException malformed){return false;}
 }
 private static boolean id(String value){
  return value!=null&&!value.isEmpty()&&value.length()<=240
   &&!space(value.codePointAt(0))&&!space(value.codePointBefore(value.length()))
   &&value.codePoints().noneMatch(c->c<32||c>=127&&c<=159||c>=0xd800&&c<=0xdfff);
 }
 private static boolean space(int cp){return cp==0xfeff||Character.isWhitespace(cp)||Character.isSpaceChar(cp);}
 private static boolean matches(Pattern pattern,String value){return value!=null&&pattern.matcher(value).matches();}
}
