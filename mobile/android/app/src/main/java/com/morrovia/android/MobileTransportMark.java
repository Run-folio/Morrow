package com.morrovia.android;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/** Immutable command and canonical acknowledgement for a traveller's mark, never a provider booking. */
final class MobileTransportMark {
 private static final int BODY_LIMIT=8192;
 private static final Pattern UUID_V4=Pattern.compile("[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}");
 private static final Pattern DAY=Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");
 private static final Set<String> MODES=Set.of("flight","train","ferry","road");
 private static final Set<String> BOOKING_FIELDS=Set.of(
  "id","type","title","date","endDate","confirmation","url","location","notes","transportDetails",
  "transportLegBinding","travellerMarkedBooked","importDetails","mobileTransportMarkOperationId","mobileTransportDepartureDate");

 record Scope(String revision,String legId,String mode,String fromEndpointId,String toEndpointId,String departureDate){
  Scope{
   PersonalPlan.revision(revision);
   if(!PersonalPlan.identifier(legId)||mode==null||!MODES.contains(mode)||
      !PersonalPlan.identifier(fromEndpointId)||!PersonalPlan.identifier(toEndpointId)||fromEndpointId.equals(toEndpointId)||
      departureDate==null||!DAY.matcher(departureDate).matches())throw new IllegalArgumentException("Invalid saved connection");
   try{LocalDate.parse(departureDate);}
   catch(DateTimeParseException bad){throw new IllegalArgumentException("Invalid departure date");}
  }
 }
 static final class Command{
  private final String operationId,body;
  private final Scope scope;
  private Command(String operationId,Scope scope,String exactBody){this.operationId=operationId;this.scope=scope;this.body=exactBody;}
  String operationId(){return operationId;}
  Scope scope(){return scope;}
  String body(){return body;}
  @Override public boolean equals(Object other){return other instanceof Command c&&body.equals(c.body)&&scope.equals(c.scope);}
  @Override public int hashCode(){return Objects.hash(body,scope);}
  @Override public String toString(){return "Private transport mark command";}
 }
 static Command request(Scope scope)throws JSONException{return request(UUID.randomUUID().toString(),scope);}
 static Command request(String operationId,Scope scope)throws JSONException{
  validOperation(operationId);Objects.requireNonNull(scope);
  return new Command(operationId,scope,new JSONObject().put("operationId",operationId).put("expectedRevision",scope.revision())
   .put("legId",scope.legId()).put("mode",scope.mode()).put("fromEndpointId",scope.fromEndpointId())
   .put("toEndpointId",scope.toEndpointId()).put("departureDate",scope.departureDate()).toString());
 }
 static Command parse(String exactBody)throws JSONException{
  if(exactBody==null||exactBody.length()>BODY_LIMIT||exactBody.getBytes(StandardCharsets.UTF_8).length>BODY_LIMIT)
   throw new JSONException("Transport mark body too large");
  var tokenizer=new JSONTokener(exactBody);
  if(!(tokenizer.nextValue() instanceof JSONObject j)||tokenizer.nextClean()!=0||j.length()!=7)
   throw new JSONException("Unexpected transport mark format");
  String operationId=PersonalPlan.string(j,"operationId");validOperation(operationId);
  var scope=new Scope(PersonalPlan.string(j,"expectedRevision"),PersonalPlan.string(j,"legId"),PersonalPlan.string(j,"mode"),
    PersonalPlan.string(j,"fromEndpointId"),PersonalPlan.string(j,"toEndpointId"),PersonalPlan.string(j,"departureDate"));
  return new Command(operationId,scope,exactBody);
 }
 private static void validOperation(String id){
  if(id==null||!UUID_V4.matcher(id).matches())throw new IllegalArgumentException("Invalid transport mark operation");
 }
 static void requireScope(String owner,String trip){
  if(!PersonalPlan.identifier(owner))throw new IllegalArgumentException("Invalid verified owner");
  ApiContract.trip(trip);
 }

 static final class Receipt{
  private final String owner,tripId,snapshot;
  private final Command command;
  private Receipt(String owner,String tripId,Command command,JSONObject trip){
   this.owner=owner;this.tripId=tripId;this.command=command;snapshot=trip.toString();
  }
  boolean proves(String owner,String tripId,Command command){
   return this.owner.equals(owner)&&this.tripId.equals(tripId)&&this.command.equals(command);
  }
  JSONObject trip()throws JSONException{return new JSONObject(snapshot);}
  @Override public String toString(){return "Private confirmed transport mark receipt";}
 }
 static Receipt ack(int status,JSONObject reply,Command command,String tripId,String owner,String currentRevision)throws JSONException{
  requireScope(owner,tripId);
  String outcome=status==201?"marked":status==200?"already-saved":"";
  String bookingId="transport-"+command.scope().legId();
  if(outcome.isEmpty()||reply==null||reply.length()!=4||!outcome.equals(reply.opt("outcome"))||
    !command.operationId().equals(reply.opt("operationId"))||!bookingId.equals(reply.opt("bookingId")))
   throw new JSONException("Transport mark has not been confirmed");
  var trip=reply.getJSONObject("trip");var updated=PersonalPlan.revision(PersonalPlan.string(trip,"updatedAt"));
  var current=PersonalPlan.revision(currentRevision);
  if(!tripId.equals(trip.opt("id"))||!owner.equals(trip.opt("ownerId"))||
     !(trip.opt("schemaVersion") instanceof Number n)||n.doubleValue()!=2||
     !updated.isAfter(PersonalPlan.revision(command.scope().revision()))||updated.isBefore(current)||status==201&&updated.equals(current))
    throw new JSONException("Transport mark revision does not match");
  var bookings=trip.getJSONObject("brief").getJSONArray("bookings");
  int exact=0;
  for(int i=0;i<bookings.length();i++){
   var candidate=bookings.optJSONObject(i);
   if(candidate==null||!bookingId.equals(candidate.opt("id")))continue;
   if(++exact!=1||!matchesBooking(candidate,command))throw new JSONException("Canonical transport mark did not match");
  }
  if(exact!=1)throw new JSONException("Missing canonical transport mark");
  return new Receipt(owner,tripId,command,trip);
 }
 private static boolean matchesBooking(JSONObject booking,Command command)throws JSONException{
  var scope=command.scope();
  // The mark itself is not a confirmed booking or a provider ticket. Booked-
  // for date stays null; the dedicated departure marker is the itinerary day.
  if(!"transport".equals(booking.opt("type"))||!Boolean.TRUE.equals(booking.opt("travellerMarkedBooked"))||
    !command.operationId().equals(booking.opt("mobileTransportMarkOperationId"))||
    !scope.departureDate().equals(booking.opt("mobileTransportDepartureDate")))return false;
  for(var keys=booking.keys();keys.hasNext();)if(!BOOKING_FIELDS.contains(keys.next()))return false;
  for(String field:new String[]{"date","endDate","confirmation","url","location","importDetails"})if(!booking.isNull(field))return false;
  if(!booking.isNull("notes")&&(!(booking.opt("notes") instanceof JSONArray notes)||notes.length()!=0))return false;
  if(!booking.isNull("transportDetails")){
   var detail=booking.getJSONObject("transportDetails");
   for(var keys=detail.keys();keys.hasNext();)if(!Set.of("mode","from","to").contains(keys.next()))return false;
   if(!scope.mode().equals(detail.opt("mode")))return false;
  }
  var binding=booking.getJSONObject("transportLegBinding");
  return scope.legId().equals(binding.opt("legId"))&&scope.mode().equals(binding.opt("mode"))&&
    scope.fromEndpointId().equals(binding.opt("fromEndpointId"))&&scope.toEndpointId().equals(binding.opt("toEndpointId"));
 }
}
