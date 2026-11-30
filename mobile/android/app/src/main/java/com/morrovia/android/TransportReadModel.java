package com.morrovia.android;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Read once into a presentation snapshot; saved trip documents and intents are never mutated. */
record TransportReadModel(List<Leg> legs,int unmatchedBookingCount) {
 record Leg(String id,String from,String to,String date,String mode,String modeLabel,String timing,String timingState,String bookingState,
            String fromId,String toId,boolean canMark){}
 static TransportReadModel from(JSONObject obj)throws JSONException{
  JSONArray source=obj.getJSONArray("legs");
  if(source.length()>500)throw new JSONException("Unexpected number of connections");
  Object count=obj.get("unmatchedBookingCount");
  if(!(count instanceof Number n)||n.intValue()<0||n.doubleValue()!=n.intValue())throw new JSONException("Invalid count");
  int unmatched=n.intValue();
  var rows=new ArrayList<Leg>();var ids=new HashSet<String>();
  for(int i=0;i<source.length();i++){
   JSONObject leg=source.getJSONObject(i);
   String id=label(leg,"id",190);
   if(!ids.add(id))throw new JSONException("Duplicate connection");
   JSONObject from=leg.getJSONObject("from"),to=leg.getJSONObject("to");
   String fromId=from.has("id")?label(from,"id",240):null,toId=to.has("id")?label(to,"id",240):null;
   String bookingState=label(leg,"bookingState",30),mode=label(leg,"mode",20),date=optionalLabel(leg,"date",10);
   Object mark=leg.has("canMark")?leg.get("canMark"):Boolean.FALSE;
   if(!(mark instanceof Boolean canMark))throw new JSONException("Invalid booking capability");
   if(canMark&&(!"not-booked".equals(bookingState)||!java.util.Set.of("flight","train","ferry","road").contains(mode)
      ||fromId==null||toId==null||fromId.equals(toId)||!safeDate(date)))
    throw new JSONException("Invalid mark target");
   rows.add(new Leg(id,label(from,"name",180),label(to,"name",180),date,mode,label(leg,"modeLabel",100),
      optionalLabel(leg,"timing",100),label(leg,"timingState",30),bookingState,fromId,toId,canMark));
  }
  return new TransportReadModel(List.copyOf(rows),unmatched);
 }
 private static boolean safeDate(String value){
  try{return value!=null&&value.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")&&java.time.LocalDate.parse(value).getYear()>0;}
  catch(java.time.DateTimeException invalid){return false;}
 }
 private static String optionalLabel(JSONObject obj,String field,int limit)throws JSONException{
  if(!obj.has(field))throw new JSONException("Missing connection field");
  return obj.isNull(field)?null:label(obj,field,limit);
 }
 private static String label(JSONObject obj,String field,int limit)throws JSONException{
  var value=obj.get(field);
  if(value instanceof String text&&!text.isBlank()&&text.length()<=limit&&text.chars().noneMatch(c->c<32||c==127))return text;
  throw new JSONException("Invalid connection field");
 }
}
