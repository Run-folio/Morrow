package com.morrovia.android;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/** Read-only handoff for a single saved-trip revision; not live inventory or proof of a booking. */
record StaysReadModel(String tripId,String revision,List<Stop> stops,int unmatchedStayCount) {
 private static final int MAX_STOPS=500,MAX_NIGHTS=3660,MAX_REFERENCES=500,MAX_UNMATCHED=1000;
 private static final Pattern DAY=Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");
 private static final String[] ENVELOPE={"tripId","revision","stops","unmatchedStayCount"};
 private static final String[] STOP={"id","name","order","nights","checkIn","checkOut","stay","needsReview","savedReferenceCount"};
 private static final String[] STAY={"name","location","recordedBookingDetails","dateNeedsReview"};

 record Stop(String id,String name,int order,Integer nights,String checkIn,String checkOut,Stay stay,
             boolean needsReview,int savedReferenceCount){}
 record Stay(String name,String location,boolean recordedBookingDetails,boolean dateNeedsReview){}

 static StaysReadModel from(JSONObject doc,String expectedTripId,String expectedRevision)throws JSONException{
  allowedFields(doc,ENVELOPE);
  var tripId=text(doc,"tripId",100,false);
  var revision=text(doc,"revision",128,false);
  if(!TransportDisplay.forCurrent(tripId,revision,expectedTripId,expectedRevision))
   throw new JSONException("Stays and saved trip revision do not match.");
  var values=doc.getJSONArray("stops");
  if(values.length()>MAX_STOPS)throw new JSONException("Unexpected number of stay candidates.");
  var rows=new ArrayList<Stop>(values.length());
  var identities=new HashSet<String>();
  LocalDate previousCheckOut=null;
  for(int i=0;i<values.length();i++){
   var row=values.getJSONObject(i);
   allowedFields(row,STOP);
   var id=text(row,"id",190,false);
   if(!identities.add(id))throw new JSONException("Duplicate stay occurrence.");
   int order=number(row,"order",1,MAX_STOPS,false);
   if(order!=i+1)throw new JSONException("Unexpected saved stay ordering.");

   Integer nights=number(row,"nights",1,MAX_NIGHTS,true);
   String checkIn=text(row,"checkIn",10,true),checkOut=text(row,"checkOut",10,true);
   if((checkIn==null)!=(checkOut==null))throw new JSONException("Incomplete saved stay dates.");
   if(checkIn!=null){
    LocalDate arrival=date(checkIn),departure=date(checkOut);
    long span=ChronoUnit.DAYS.between(arrival,departure);
    if(span<1||span>MAX_NIGHTS||previousCheckOut!=null&&arrival.isBefore(previousCheckOut)||
       nights!=null&&span!=nights)
     throw new JSONException("Inconsistent saved stay dates.");
    previousCheckOut=departure;
   }

   Stay stay=null;
   boolean needsReview=flag(row,"needsReview");
   if(!row.isNull("stay")){
    var nested=row.getJSONObject("stay");
    allowedFields(nested,STAY);
    boolean dateNeedsReview=flag(nested,"dateNeedsReview");
    if(checkIn==null&&!dateNeedsReview)throw new JSONException("Unresolved property dates require review.");
    stay=new Stay(text(nested,"name",180,false),text(nested,"location",240,true),
      flag(nested,"recordedBookingDetails"),dateNeedsReview);
   }
   if(!needsReview&&(nights==null||checkIn==null||stay!=null&&stay.dateNeedsReview()))
    throw new JSONException("Unresolved stay was marked as ready.");
   rows.add(new Stop(id,text(row,"name",180,false),order,nights,checkIn,checkOut,stay,needsReview,
     number(row,"savedReferenceCount",0,MAX_REFERENCES,false)));
  }
  return new StaysReadModel(tripId,revision,List.copyOf(rows),number(doc,"unmatchedStayCount",0,MAX_UNMATCHED,false));
 }

 private static void allowedFields(JSONObject doc,String[] fields)throws JSONException{
  if(doc==null||doc.length()!=fields.length)throw new JSONException("Unexpected Stays read model.");
  for(String field:fields)if(!doc.has(field))throw new JSONException("Incomplete Stays read model.");
 }
 private static String text(JSONObject doc,String field,int max,boolean nullable)throws JSONException{
  Object value=doc.get(field);
  if(value==JSONObject.NULL&&nullable)return null;
  if(value instanceof String t&&!t.isBlank()&&t.length()<=max&&t.equals(t.strip())&&
     t.codePoints().noneMatch(c->Character.isISOControl(c)||c>=0xd800&&c<=0xdfff))return t;
  throw new JSONException("Invalid saved stay text.");
 }
 private static Integer number(JSONObject doc,String field,int lower,int upper,boolean nullable)throws JSONException{
  Object value=doc.get(field);
  if(value==JSONObject.NULL&&nullable)return null;
  if(value instanceof Number n){
   int i=n.intValue();if(i>=lower&&i<=upper&&n.doubleValue()==i)return i;
  }
  throw new JSONException("Invalid saved stay count.");
 }
 private static boolean flag(JSONObject doc,String field)throws JSONException{
  if(doc.get(field) instanceof Boolean value)return value;
  throw new JSONException("Invalid saved stay state.");
 }
 private static LocalDate date(String value)throws JSONException{
  try{if(DAY.matcher(value).matches())return LocalDate.parse(value);}
  catch(DateTimeParseException invalid){throw new JSONException("Invalid saved stay date.");}
  throw new JSONException("Invalid saved stay date.");
 }
}
