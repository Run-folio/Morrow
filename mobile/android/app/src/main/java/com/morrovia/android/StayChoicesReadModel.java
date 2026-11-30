package com.morrovia.android;

import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** One fixed, owner-verified Stays search scope. Results are named map places, never rates or bookings. */
record StayChoicesReadModel(String tripId,String revision,String stopId,String checkIn,String checkOut,int travellers,
                            String state,Point center,List<Candidate> candidates) {
 private static final int MAX_CANDIDATES=8,MAX_TRAVELLERS=16,MAX_TOKEN=4096;
 private static final Set<String> STATES=Set.of("ready","empty","unavailable","identity-required","disabled");
 private static final Pattern DAY=Pattern.compile("[0-9]{4}-[0-9]{2}-[0-9]{2}");
 private static final Pattern PLACE_ID=Pattern.compile("(?:osm|photon)-[A-Za-z0-9_.-]{1,100}");
 private static final Pattern PROOF=Pattern.compile("[A-Za-z0-9_-]+[.][A-Za-z0-9_-]{43}");
 private static final String[] TOP={"tripId","revision","stopId","checkIn","checkOut","travellers","state","center","candidates"};
 private static final String[] CANDIDATE={"id","name","address","coordinates"};

 record Point(double longitude,double latitude){}
 record Candidate(String id,String name,String address,Point coordinates,String selectionToken){
  boolean canSelect(){return selectionToken!=null;}
  @Override public String toString(){return "Stay candidate (private)";}
 }
 @Override public String toString(){return "Stay choices (private)";}
 Candidate candidate(String id){
  if(id!=null)for(var row:candidates)if(id.equals(row.id()))return row;
  return null;
 }

 static StayChoicesReadModel from(JSONObject doc,String expectedTripId,String expectedRevision,String expectedStopId,
                                   String expectedCheckIn,String expectedCheckOut)throws JSONException{
  fields(doc,TOP,null);
  String id=text(doc,"tripId",100,false),revision=text(doc,"revision",128,false),stop=text(doc,"stopId",190,false);
  String checkIn=text(doc,"checkIn",10,false),checkOut=text(doc,"checkOut",10,false);
  if(!TransportDisplay.forCurrent(id,revision,expectedTripId,expectedRevision)||!stop.equals(expectedStopId)
    ||!checkIn.equals(expectedCheckIn)||!checkOut.equals(expectedCheckOut)||!date(checkIn).isBefore(date(checkOut)))
   throw new JSONException("Stay choices and target dates do not match.");
  var rawParty=doc.get("travellers");
  if(!(rawParty instanceof Number n)||n.intValue()<1||n.intValue()>MAX_TRAVELLERS||n.intValue()!=n.doubleValue())
   throw new JSONException("Invalid saved traveller count.");
  String state=text(doc,"state",24,false);
  if(!STATES.contains(state))throw new JSONException("Unknown stay choices state.");
  Point center=doc.isNull("center")?null:point(doc.getJSONArray("center"));
  var source=doc.getJSONArray("candidates");
  if(source.length()>MAX_CANDIDATES||"ready".equals(state)!=(source.length()>0)||"ready".equals(state)&&center==null)
   throw new JSONException("Inconsistent stay candidates.");
  var ids=new HashSet<String>();var rows=new ArrayList<Candidate>(source.length());
  for(int i=0;i<source.length();i++){
   var row=source.getJSONObject(i);
   fields(row,CANDIDATE,"selectionToken");
   String candidateId=text(row,"id",190,false);
   if(!PLACE_ID.matcher(candidateId).matches()||!ids.add(candidateId))
    throw new JSONException("Invalid or duplicate stay candidate identity.");
   String token=row.has("selectionToken")?text(row,"selectionToken",MAX_TOKEN,false):null;
   if(token!=null&&!PROOF.matcher(token).matches())throw new JSONException("Invalid stay selection proof.");
   rows.add(new Candidate(candidateId,text(row,"name",180,false),text(row,"address",240,true),
    point(row.getJSONArray("coordinates")),token));
  }
  return new StayChoicesReadModel(id,revision,stop,checkIn,checkOut,n.intValue(),state,center,List.copyOf(rows));
 }
 static StayChoicesReadModel from(JSONObject doc,String expectedTripId,String expectedRevision,String expectedStopId,
                                   String expectedCheckIn,String expectedCheckOut,int expectedTravellers)throws JSONException{
  var model=from(doc,expectedTripId,expectedRevision,expectedStopId,expectedCheckIn,expectedCheckOut);
  if(model.travellers()!=expectedTravellers)throw new JSONException("Stay choices and saved traveller count do not match.");
  return model;
 }
 private static void fields(JSONObject doc,String[] fields,String optional)throws JSONException{
  if(doc==null||doc.length()!=fields.length+(optional!=null&&doc.has(optional)?1:0))
   throw new JSONException("Unexpected stay choices data.");
  for(String field:fields)if(!doc.has(field))throw new JSONException("Incomplete stay choices data.");
 }
 private static String text(JSONObject o,String key,int max,boolean nullable)throws JSONException{
  Object value=o.get(key);
  if(value==JSONObject.NULL&&nullable)return null;
  if(value instanceof String s&&!s.isBlank()&&s.strip().equals(s)&&s.length()<=max&&
     s.codePoints().noneMatch(cp->Character.isISOControl(cp)||cp>=0xd800&&cp<=0xdfff))return s;
  throw new JSONException("Invalid stay choice text.");
 }
 private static LocalDate date(String s)throws JSONException{
  try{if(DAY.matcher(s).matches())return LocalDate.parse(s);}
  catch(DateTimeParseException ignored){}
  throw new JSONException("Invalid saved stay dates.");
 }
 private static Point point(JSONArray coordinates)throws JSONException{
  if(coordinates.length()!=2)throw new JSONException("Invalid stay coordinate pair.");
  return new Point(angle(coordinates.get(0),180),angle(coordinates.get(1),90));
 }
 private static double angle(Object value,int limit)throws JSONException{
  if(value instanceof Number n&&Double.isFinite(n.doubleValue())&&Math.abs(n.doubleValue())<=limit)return n.doubleValue();
  throw new JSONException("Invalid stay coordinate.");
 }
}
