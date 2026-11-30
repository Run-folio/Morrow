package com.morrovia.android;

import java.time.Instant;
import java.time.LocalDate;
import java.util.Objects;
import org.json.JSONException;
import org.json.JSONObject;

/** The command carries one signed mapped choice; local fields are for proof/display only. */
final class MobileStayPlan {
 static void requireScope(String owner,String trip){
  if(!PersonalPlan.identifier(owner))throw new IllegalArgumentException("Invalid verified owner");
  ApiContract.trip(trip);
 }
 record Scope(String revision,String stopId,String checkIn,String checkOut,int travellers) {
  Scope {
   Instant.parse(revision);
   if(!PersonalPlan.identifier(stopId)||!LocalDate.parse(checkOut).isAfter(LocalDate.parse(checkIn))||travellers<1||travellers>16)
    throw new IllegalArgumentException("Invalid saved overnight visit");
  }
  JSONObject body()throws JSONException{return new JSONObject().put("expectedRevision",revision).put("stopId",stopId).put("checkIn",checkIn).put("checkOut",checkOut);}
 }
 record Command(String operationId,Scope scope,String candidateId,String name,String address,double longitude,double latitude,String body) {
  @Override public String toString(){return "Private mapped-stay command";}
 }
 static Command request(Scope scope,StayChoicesReadModel.Candidate c)throws JSONException{
  String id=java.util.UUID.randomUUID().toString();
  String body=scope.body().put("travellers",scope.travellers()).put("operationId",id).put("selectionToken",c.selectionToken()).toString();
  return parse(body,c.id(),c.name(),c.address()==null?"":c.address(),c.coordinates().longitude(),c.coordinates().latitude());
 }
 static Command parse(String body,String candidate,String name,String address,double longitude,double latitude)throws JSONException{
  if(body==null||body.length()>8192||candidate==null||!candidate.matches("(?:osm|photon)-[A-Za-z0-9_.-]{1,100}")
     ||name==null||name.isBlank()||!PersonalPlan.allowed(name,180,false)||address==null||!PersonalPlan.allowed(address,240,false)
     ||!Double.isFinite(longitude)||Math.abs(longitude)>180||!Double.isFinite(latitude)||Math.abs(latitude)>90)throw new JSONException("Invalid stay choice");
  var j=new JSONObject(body);String id=j.getString("operationId"),token=j.getString("selectionToken");
  if(j.length()!=7||!ApiContract.isPlanId(id)||token.length()>4096||!token.matches("[A-Za-z0-9_-]+[.][A-Za-z0-9_-]{43}"))throw new JSONException("Invalid stay proof");
  var scope=new Scope(j.getString("expectedRevision"),j.getString("stopId"),j.getString("checkIn"),j.getString("checkOut"),j.getInt("travellers"));
  return new Command(id,scope,candidate,name.trim().replaceAll("\\s+"," "),address.trim(),longitude,latitude,body);
 }
 static final class Receipt {
  private final String owner,id,document;
  private final Command command;
  private Receipt(String owner,String id,Command command,JSONObject trip){this.owner=owner;this.id=id;this.command=command;document=trip.toString();}
  boolean proves(String owner,String id,Command expect){return this.owner.equals(owner)&&this.id.equals(id)&&this.command.equals(expect);}
  JSONObject trip()throws JSONException{return new JSONObject(document);}
 }
 static Receipt ack(int status,JSONObject reply,Command command,String tripId,String owner,String revision)throws JSONException {
  String outcome=status==201?"planned":status==200?"already-saved":"";
  if(outcome.isEmpty()||!outcome.equals(reply.opt("outcome"))||!command.operationId().equals(reply.opt("operationId")))throw new JSONException("Missing planned stay receipt");
  var s=command.scope();var trip=reply.getJSONObject("trip");var updated=Instant.parse(trip.getString("updatedAt"));
  if(!tripId.equals(trip.opt("id"))||!owner.equals(trip.opt("ownerId"))||trip.optInt("schemaVersion")!=2||trip.optInt("travellers")!=s.travellers()
     ||!updated.isAfter(Instant.parse(s.revision()))||updated.isBefore(Instant.parse(revision)))throw new JSONException("Wrong saved trip revision");
  int exact=0;var stops=trip.getJSONArray("stops");
  for(int i=0;i<stops.length();i++){
   var stop=stops.getJSONObject(i);if(!s.stopId().equals(stop.opt("id")))continue;
   if(!s.checkIn().equals(stop.opt("arrivalDate"))||!s.checkOut().equals(stop.opt("departureDate")))throw new JSONException("Wrong saved overnight dates");
   exact++;
  }
  if(exact!=1)throw new JSONException("Missing exact saved stop");
  var stay=reply.getJSONObject("stay");var pin=reply.getJSONObject("pin");
  var binding=stay.getJSONObject("mobileStayBinding");String pinId=binding.getString("pinId");
  if(!("stay-"+s.stopId()).equals(stay.opt("id"))||!"stay".equals(stay.opt("type"))||!command.name().equals(stay.opt("title"))
     ||!command.address().equals(stay.isNull("location")?"":stay.getString("location"))||!stay.isNull("confirmation")||!stay.isNull("url")||!stay.isNull("importDetails")
     ||!command.operationId().equals(stay.opt("mobileStayOperationId"))||!s.checkIn().equals(stay.opt("date"))
     ||!s.stopId().equals(binding.opt("stopId"))||!s.checkIn().equals(binding.opt("checkIn"))||!s.checkOut().equals(binding.opt("checkOut"))||binding.optInt("travellers")!=s.travellers()
     ||!pinId.equals(pin.opt("id"))||!pinId.endsWith("-stay-openstreetmap-"+command.candidateId().replaceAll("[^A-Za-z0-9_-]+","-"))||!"stay".equals(pin.opt("category"))
     ||!command.name().equals(pin.opt("title"))||!matchesPoint(pin.opt("longitude"),command.longitude())
     ||!matchesPoint(pin.opt("latitude"),command.latitude()))throw new JSONException("Wrong saved mapped candidate");
  var brief=trip.getJSONObject("brief");
  if(!unique(brief.getJSONArray("bookings"),stay)||!unique(brief.getJSONArray("mapPins"),pin))throw new JSONException("Canonical stay or pin missing");
  var rows=trip.getJSONArray("planItems");boolean exactDay=false;
  for(int i=0;i<rows.length();i++){var row=rows.getJSONObject(i);if(pin.optInt("dayNumber",-1)==row.optInt("dayNumber",-2)&&s.stopId().equals(row.opt("stopId"))&&s.checkIn().equals(row.opt("date")))exactDay=true;}
  if(!exactDay)throw new JSONException("Pin did not belong to this overnight visit");
  return new Receipt(owner,tripId,command,trip);
 }
 private static boolean matchesPoint(Object actual,double expected){
  return actual instanceof Number n&&Double.isFinite(n.doubleValue())&&Math.abs(n.doubleValue()-expected)<=1e-7;
 }
 private static boolean unique(org.json.JSONArray all,JSONObject expected)throws JSONException{
  int count=0;for(int i=0;i<all.length();i++){var value=all.getJSONObject(i);if(Objects.equals(expected.opt("id"),value.opt("id"))){
   if(value.length()!=expected.length())return false;
   for(var keys=expected.keys();keys.hasNext();){var key=keys.next();if(!Objects.toString(expected.opt(key)).equals(Objects.toString(value.opt(key))))return false;}
   count++;
  }}return count==1;
 }
}
