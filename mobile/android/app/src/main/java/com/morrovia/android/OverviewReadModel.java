package com.morrovia.android;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Objects;
import org.json.JSONException;
import org.json.JSONObject;

record OverviewReadModel(String dateLabel,Integer duration,Integer overnightStops,Integer transfers,List<Stop> route,Progress days,Progress stays,Progress transport){
 record Stop(String name,String nights){}
 record Progress(Integer current,Integer total){
  int percent(){return total==null||total==0?-1:current.equals(total)?100:Math.min(99,(int)Math.round(100.0*current/total));}
  String caption(String units,String unresolved){
   return total==null?unresolved:current+" of "+total+" "+units;
  }
 }
 static OverviewReadModel from(JSONObject o)throws JSONException{
  var entries=o.getJSONArray("route");
  if(entries.length()>500)throw new JSONException("Unexpected number of stops");
  var unique=new HashSet<String>();var stops=new ArrayList<Stop>();
  for(int i=0;i<entries.length();i++){
   var row=entries.getJSONObject(i);
   if(!unique.add(label(row,"id",190)))throw new JSONException("Duplicate stop");
   stops.add(new Stop(label(row,"name",180),label(row,"nightsLabel",60)));
  }
  Integer duration=count(o,"durationDays"),overnight=count(o,"overnightStops"),transfers=count(o,"transfers");
  var progress=o.getJSONObject("progress");
  return new OverviewReadModel(label(o,"dateLabel",100),duration,overnight,transfers,List.copyOf(stops),
     metric(progress.getJSONObject("days"),duration),metric(progress.getJSONObject("stays"),overnight),metric(progress.getJSONObject("transport"),transfers));
 }
 private static Progress metric(JSONObject p,Integer expected)throws JSONException{
  Integer current=count(p,"current"),total=count(p,"total");
  if(!Objects.equals(total,expected)||(current==null)!=(total==null)||current!=null&&current>total)throw new JSONException("Inconsistent progress");
  return new Progress(current,total);
 }
 private static Integer count(JSONObject o,String key)throws JSONException{
  Object value=o.get(key);if(value==JSONObject.NULL)return null;
  if(value instanceof Number n&&n.intValue()>=0&&n.doubleValue()==n.intValue())return n.intValue();
  throw new JSONException("Invalid trip count");
 }
 private static String label(JSONObject o,String key,int max)throws JSONException{
  Object value=o.get(key);
  if(value instanceof String t&&!t.isBlank()&&t.length()<=max&&t.chars().noneMatch(c->c<32||c==127))return t;
  throw new JSONException("Invalid trip label");
 }
 String dateSummary(){return duration==null?dateLabel:dateLabel+" · "+countLabel(duration,"day");}
 String stopSummary(){return (overnightStops==null?"Overnight stops to confirm":countLabel(overnightStops,"overnight stop"))
   +" · "+(transfers==null?"Transfers to confirm":countLabel(transfers,"transfer"));}
 private static String countLabel(int count,String noun){return count+" "+noun+(count==1?"":"s");}
}
