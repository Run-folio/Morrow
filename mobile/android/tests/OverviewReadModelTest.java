package com.morrovia.android;

import org.json.JSONException;
import org.json.JSONObject;

final class OverviewReadModelTest {
 private static final String FIRST="{\"id\":\"a\",\"name\":\"Tokyo\",\"nightsLabel\":\"2 nights\"}";
 private static final String SECOND="{\"id\":\"b\",\"name\":\"Tokyo\",\"nightsLabel\":\"Nights to confirm\"}";
 private static OverviewReadModel model(String entries,String progress)throws JSONException{
  String json="{\"dateLabel\":\"3 Mar – 9 Mar\",\"durationDays\":7,\"overnightStops\":null,\"transfers\":2,\"route\":["+entries+"],\"progress\":"
   +"{\"days\":"+progress+",\"stays\":{\"current\":null,\"total\":null},\"transport\":{\"current\":1,\"total\":2}}}";
  return OverviewReadModel.from(new JSONObject(json));
 }
 private static void check(boolean pass,String label){if(!pass)throw new AssertionError(label);}
 private static void reject(String entries,String progress,String label){
  try{model(entries,progress);throw new AssertionError(label);}
  catch(JSONException expected){}
 }
 public static void main(String[]ignored)throws JSONException{
  String valid="{\"current\":2,\"total\":7}";
  var o=model(FIRST+","+SECOND,valid);
  check(o.route().size()==2&&o.route().get(1).name().equals("Tokyo"),"keep valid repeated destinations");
  check(o.stopSummary().equals("Overnight stops to confirm · 2 transfers"),"unknown counts are not zero");
  check(o.dateSummary().equals("3 Mar – 9 Mar · 7 days"),"date range plus inclusive duration");
  check(o.days().caption("days shaped","confirm").equals("2 of 7 days shaped"),"display named count from model");
  check(o.days().percent()==29&&o.stays().percent()==-1,"progress only when known, nonzero denominator");
  check(o.stays().caption("stays selected","Confirm overnight stops").equals("Confirm overnight stops"),"empty is not complete when unresolved");
  reject(FIRST+","+FIRST,valid,"reject duplicate occurrence");
  reject(FIRST,"{\"current\":8,\"total\":7}","reject impossible counts");
  reject(FIRST,"{\"current\":2.5,\"total\":7}","reject fractional counts");
  reject(FIRST,"{\"current\":1,\"total\":null}","reject inconsistent unknown count");
  check(new OverviewReadModel.Progress(199,200).percent()==99,"partial progress cannot look complete");
  System.out.println("11 native Overview route and progress decoding checks passed.");
 }
}
