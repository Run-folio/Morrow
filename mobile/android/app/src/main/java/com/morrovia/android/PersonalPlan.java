package com.morrovia.android;

import java.time.Instant;
import java.time.LocalDate;
import java.util.*;
import org.json.*;

/** Immutable command and acknowledgement for a plan authored by the traveller, not a booking. */
final class PersonalPlan {
 static final int TITLE=160, LOCATION=240, NOTES=1000;
 record Target(String dayId,String stopId,String date){
  Target{
   if(!identifier(dayId)||!identifier(stopId)||date==null||!date.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))throw new IllegalArgumentException("Invalid calendar day");
   try{LocalDate.parse(date);}catch(RuntimeException e){throw new IllegalArgumentException("Invalid calendar date");}
  }
  boolean same(JSONObject day){return day!=null&&dayId.equals(day.opt("id"))&&stopId.equals(day.opt("stopId"))&&date.equals(day.opt("date"));}
 }
 record Fields(String title,String startsAt,String location,String notes){
  Fields{Objects.requireNonNull(title);Objects.requireNonNull(startsAt);Objects.requireNonNull(location);Objects.requireNonNull(notes);}
  Fields canonical(){
   String t=trim(title),l=trim(location),n=trim(notes.replace("\r\n","\n").replace('\r','\n'));
   if(t.isEmpty()||!allowed(title,TITLE,false)||!allowed(location,LOCATION,false)||!allowed(notes,NOTES,true)
       ||!startsAt.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]"))throw new IllegalArgumentException("Enter a title and a valid start time.");
   return new Fields(t,startsAt,l,n);
  }
  @Override public String toString(){return "Personal plan fields (private)";}
 }
 record Saved(String id,Target target,Fields fields){
  Saved{
   if(!ApiContract.isPlanId(id)||
      !fields.equals(fields.canonical()))throw new IllegalArgumentException("Unexpected personal plan");
  }
  JSONObject json()throws JSONException{
   return new JSONObject().put("id",id).put("dayId",target.dayId()).put("stopId",target.stopId()).put("date",target.date())
     .put("title",fields.title()).put("startsAt",fields.startsAt()).put("location",fields.location()).put("notes",fields.notes());
  }
 }
 record Command(Saved plan,String revision,String body){ @Override public String toString(){return "Personal plan command (private)";} }
 record Edit(Saved plan,String operationId,String revision,String body){ @Override public String toString(){return "Personal plan edit (private)";} }
 static Edit editRequest(String operationId,Saved original,String rev,Fields raw)throws JSONException{
  validOperation(operationId);revision(rev);
  var next=new Saved(original.id(),original.target(),raw.canonical());
  if(next.equals(original))throw new IllegalArgumentException("Enter a change to save.");
  var body=next.json();body.remove("id");body.put("operationId",operationId).put("expectedRevision",rev);
  return new Edit(next,operationId,rev,body.toString());
 }
 static Edit parseEdit(String planId,String exact)throws JSONException{
  var json=new JSONObject(exact);
  if(json.length()!=9||json.has("id"))throw new JSONException("Unexpected personal plan edit");
  String rev=string(json,"expectedRevision"),op=string(json,"operationId");
  validOperation(op);revision(rev);
  return new Edit(saved(planId,json),op,rev,exact);
 }
 private static void validOperation(String id){if(!ApiContract.isPlanId(id))throw new IllegalArgumentException("Invalid plan operation ID");}
 static Command request(String id,String rev,Target target,Fields raw)throws JSONException{
  revision(rev);
  var plan=new Saved(id,target,raw.canonical());
  return new Command(plan,rev,plan.json().put("expectedRevision",rev).toString());
 }
 static Command parse(String exact)throws JSONException{
  var json=new JSONObject(exact);String rev=string(json,"expectedRevision");revision(rev);
  if(json.length()!=9)throw new JSONException("Unexpected personal plan command");
  return new Command(saved(json),rev,exact);
 }
 static Saved saved(JSONObject json)throws JSONException{
  return saved(string(json,"id"),json);
 }
 private static Saved saved(String planId,JSONObject json)throws JSONException{
  return new Saved(planId,new Target(string(json,"dayId"),string(json,"stopId"),string(json,"date")),
    new Fields(string(json,"title"),string(json,"startsAt"),string(json,"location"),string(json,"notes")));
 }
 static List<Saved> savedIn(JSONObject trip)throws JSONException{
  var brief=trip.optJSONObject("brief");
  if(brief==null||!brief.has("personalPlans"))return List.of();
  JSONArray array=brief.getJSONArray("personalPlans");
  if(array.length()>250)throw new JSONException("Unexpected personal plan count");
  var list=new ArrayList<Saved>();var ids=new HashSet<String>();
  try{
   for(int i=0;i<array.length();i++){var row=array.getJSONObject(i);if(row.length()!=8)throw new JSONException("Unexpected personal plan fields");var p=saved(row);if(!ids.add(p.id()))throw new JSONException("Duplicate personal plan");list.add(p);}
  }catch(IllegalArgumentException e){throw new JSONException("Invalid personal plan");}
  return List.copyOf(list);
 }
 static boolean exactIn(JSONObject trip,Command command)throws JSONException{return savedIn(trip).contains(command.plan());}
 static boolean confirmedIn(JSONObject trip,Command command,String tripId,String ownerId,String current)throws JSONException{
  return canonical(trip,command.plan(),command.revision(),tripId,ownerId,current);
 }
 private static boolean canonical(JSONObject trip,Saved expected,String original,String tripId,String ownerId,String current)throws JSONException{
  return tripId.equals(trip.opt("id"))&&ownerId.equals(trip.opt("ownerId"))&&
    revision(string(trip,"updatedAt")).isAfter(revision(original))&&
    !revision(string(trip,"updatedAt")).isBefore(revision(current))&&savedIn(trip).contains(expected);
 }
 static JSONObject ack(int status,JSONObject reply,Command command,String tripId,String ownerId,String current)throws JSONException{
  String outcome=status==201?"created":status==200?"already-saved":"";
  if(outcome.isEmpty()||!outcome.equals(reply.opt("outcome"))||reply.getJSONObject("plan").length()!=8||!saved(reply.getJSONObject("plan")).equals(command.plan()))
   throw new JSONException("Unconfirmed personal plan");
  var trip=reply.getJSONObject("trip");
  if(!confirmedIn(trip,command,tripId,ownerId,current))throw new JSONException("Unconfirmed trip revision or plan");
  return trip;
 }
 static JSONObject editAck(int status,JSONObject reply,Edit command,String tripId,String ownerId,String current)throws JSONException{
  var outcome=reply.opt("outcome");
  if(status!=200||!("updated".equals(outcome)||"already-saved".equals(outcome))||
     !command.operationId().equals(reply.opt("operationId"))||reply.getJSONObject("plan").length()!=8||
     !saved(reply.getJSONObject("plan")).equals(command.plan()))throw new JSONException("Unconfirmed personal plan edit receipt");
  var trip=reply.getJSONObject("trip");
  if(!canonical(trip,command.plan(),command.revision(),tripId,ownerId,current))
   throw new JSONException("Unconfirmed trip revision or edit");
  return trip;
 }
 static boolean identifier(String x){return x!=null&&!x.isEmpty()&&x.length()<=240&&x.equals(trim(x))&&allowed(x,240,false);}
 static Instant revision(String x){
  try{if(!x.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}(?:[.][0-9]{1,9})?Z"))throw new IllegalArgumentException();return Instant.parse(x);}catch(RuntimeException e){throw new IllegalArgumentException("Invalid trip revision");}
 }
 static boolean allowed(String s,int max,boolean multiline){
  return s.length()<=max&&s.codePoints().noneMatch(c->c>=0xd800&&c<=0xdfff||(c<32||c>=127&&c<=159)&&!(multiline&&(c==9||c==10||c==13)));
 }
 static String trim(String x){
  int from=0,to=x.length();while(from<to&&space(x.charAt(from)))from++;while(to>from&&space(x.charAt(to-1)))to--;return x.substring(from,to);
 }
 private static boolean space(char x){
  return x==0xFEFF||Character.isSpaceChar(x)&&x!=0x180e||x>=9&&x<=13;
 }
 static String string(JSONObject j,String key)throws JSONException{Object x=j.get(key);if(x instanceof String s)return s;throw new JSONException("Invalid "+key);}
}
