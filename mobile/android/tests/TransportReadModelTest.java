package com.morrovia.android;

import org.json.JSONException;
import org.json.JSONObject;

final class TransportReadModelTest {
 private static final String CARD="""
  {"id":"leg-1","from":{"id":"stop-a","name":"Tokyo"},"to":{"id":"stop-b","name":"Kanazawa"},
   "date":"2027-10-30","mode":"train","modeLabel":"Rail","timing":"~3h 15m",
   "timingState":"check-timetable","bookingState":"not-booked"}
  """;
 private static TransportReadModel model(String entries,String unmatched)throws JSONException{
  return TransportReadModel.from(new JSONObject("{\"legs\":["+entries+"],\"unmatchedBookingCount\":"+unmatched+"}"));
 }
 private static void check(boolean pass,String label){if(!pass)throw new AssertionError(label);}
 private static void reject(String entries,String unmatched,String label){
  try{model(entries,unmatched);throw new AssertionError(label);}
  catch(JSONException expected){}
 }
 public static void main(String[] ignored)throws JSONException{
  var data=model(CARD,"0");
  check(data.legs().size()==1&&data.legs().get(0).from().equals("Tokyo"),"read source names and ordering");
  check(data.legs().get(0).mode().equals("train")&&data.legs().get(0).timing().equals("~3h 15m"),"mode and estimate are unchanged");
  check(model(CARD.replace("\"~3h 15m\"","null"),"1").legs().get(0).timing()==null,"missing timing stays null");
  check(model("","2").unmatchedBookingCount()==2,"retained bookings count does not invent a leg");
  reject(CARD+","+CARD,"0","duplicate ID");
  reject(CARD.replace("\"Tokyo\"","42"),"0","non-string place names cannot render");
  reject(CARD,"-1","negative count");
  reject(CARD,"1.5","fractional count must not be truncated");
  String markable=CARD.replace("\"bookingState\":\"not-booked\"","\"bookingState\":\"not-booked\",\"canMark\":true");
  check(!data.legs().get(0).canMark(),"old snapshots default to read only");
  var exact=model(markable,"0").legs().get(0);
  check(exact.canMark()&&"stop-a".equals(exact.fromId())&&"stop-b".equals(exact.toId()),"only exact occurrence IDs can target a mark");
  reject(markable.replace("\"stop-b\"","\"stop-a\""),"0","same endpoint cannot be marked");
  reject(markable.replace("\"2027-10-30\"","null"),"0","missing canonical date cannot be marked");
  reject(markable.replace("\"2027-10-30\"","\"2027-02-30\""),"0","impossible canonical date cannot be marked");
  reject(markable.replace("\"not-booked\"","\"booked\""),"0","protected status cannot advertise a mark");
  reject(markable.replace("\"canMark\":true","\"canMark\":\"true\""),"0","capability is boolean");
  reject(markable.replace("\"train\"","\"mixed\""),"0","unresolved mixed services are read only");
  System.out.println("16 native Transport JSON decoding checks passed.");
 }
}
