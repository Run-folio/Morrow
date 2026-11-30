package com.morrovia.android;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Decodes saved route geometry as-is. No fallback legs, inferred stops or provider lookups. */
record RouteMapReadModel(String tripId,String revision,List<Stop> stops,List<Leg> legs,TransportReadModel transport,boolean orsAttribution) {
 private static final int MAX_STOPS=500,MAX_LEGS=500,MAX_PATHS=32,MAX_POINTS=2000,MAX_MAP_POINTS=48_000;
 record Point(double longitude,double latitude){}
 record Stop(String id,String name,Point coordinates){}
 record Path(List<Point> coordinates,String kind){}
 record Leg(String id,String fromId,String toId,Point marker,List<Path> paths){}
 private record Ends(String from,String to){}

 static RouteMapReadModel from(JSONObject document,String expectedTripId,String expectedRevision)throws JSONException{
  if(document==null)throw new JSONException("Missing route map");
  requireIdentity(document,expectedTripId,expectedRevision);
  Object attribution=document.has("orsAttribution")?document.get("orsAttribution"):Boolean.FALSE;
  if(!(attribution instanceof Boolean orsAttribution))throw new JSONException("Invalid route attribution");
  JSONArray stopRows=document.getJSONArray("stops"),legRows=document.getJSONArray("legs");
  if(stopRows.length()>MAX_STOPS||legRows.length()>MAX_LEGS)throw new JSONException("Unexpected route map size");
  JSONObject transport=document.getJSONObject("transport");requireIdentity(transport,expectedTripId,expectedRevision);
  var transportModel=TransportReadModel.from(transport);
  var transportIds=new HashMap<String,Ends>();var transportRows=transport.getJSONArray("legs");
  for(int i=0;i<transportRows.length();i++){
   var row=transportRows.getJSONObject(i);
   String key=id(row,"id"),from=id(row.getJSONObject("from"),"id"),to=id(row.getJSONObject("to"),"id");
   if(from.equals(to)||transportIds.put(key,new Ends(from,to))!=null)throw new JSONException("Unexpected Transport identity");
  }

  var stops=new ArrayList<Stop>();var stopIds=new HashSet<String>();var plotted=new HashSet<String>();
  for(int i=0;i<stopRows.length();i++){
   var row=stopRows.getJSONObject(i);String id=id(row,"id");
   if(!stopIds.add(id))throw new JSONException("Duplicate map stop");
   Point coordinates=JSONObject.NULL.equals(row.get("coordinates"))?null:point(row.getJSONArray("coordinates"));
   if(coordinates!=null)plotted.add(id);
   stops.add(new Stop(id,label(row,"name",180),coordinates));
  }
  var legs=new ArrayList<Leg>();var legIds=new HashSet<String>();int count=0;
  for(int i=0;i<legRows.length();i++){
   var row=legRows.getJSONObject(i);String id=id(row,"id"),from=id(row,"fromId"),to=id(row,"toId");
   if(!legIds.add(id)||from.equals(to)||!plotted.contains(from)||!plotted.contains(to)||
       !new Ends(from,to).equals(transportIds.get(id)))throw new JSONException("Unexpected map connection");
   var marker=point(row.getJSONArray("marker"));var pathRows=row.getJSONArray("paths");
   if(pathRows.length()<1||pathRows.length()>MAX_PATHS)throw new JSONException("Unexpected number of map paths");
   var paths=new ArrayList<Path>();
   for(int j=0;j<pathRows.length();j++){
    var path=pathRows.getJSONObject(j);String kind=label(path,"kind",16);
    if(!kind.equals("routed")&&!kind.equals("approximate"))throw new JSONException("Unknown map path evidence");
    var raw=path.getJSONArray("coordinates");int size=raw.length();
    if(size<2||size>MAX_POINTS||count+size>MAX_MAP_POINTS)throw new JSONException("Unexpected map path size");
    count+=size;
    var coords=new ArrayList<Point>(size);
    for(int k=0;k<size;k++)coords.add(point(raw.getJSONArray(k)));
    paths.add(new Path(List.copyOf(coords),kind));
   }
   legs.add(new Leg(id,from,to,marker,List.copyOf(paths)));
  }
  return new RouteMapReadModel(expectedTripId,expectedRevision,List.copyOf(stops),List.copyOf(legs),transportModel,orsAttribution);
 }
 private static void requireIdentity(JSONObject object,String tripId,String revision)throws JSONException{
  if(!TransportDisplay.forCurrent(label(object,"tripId",100),label(object,"revision",128),tripId,revision))
   throw new JSONException("Map and saved trip revision do not match");
 }
 private static Point point(JSONArray pair)throws JSONException{
  if(pair.length()!=2)throw new JSONException("Invalid map coordinate pair");
  return new Point(angle(pair.get(0),180),angle(pair.get(1),90));
 }
 private static double angle(Object value,double limit)throws JSONException{
  if(value instanceof Number n){
   double d=n.doubleValue();if(Double.isFinite(d)&&d>=-limit&&d<=limit)return d;
  }
  throw new JSONException("Invalid map coordinate");
 }
 private static String id(JSONObject obj,String key)throws JSONException{
  String value=label(obj,key,190);
  if(!value.equals(value.strip()))throw new JSONException("Invalid map identity");
  return value;
 }
 private static String label(JSONObject obj,String key,int max)throws JSONException{
  Object value=obj.get(key);
  if(value instanceof String s&&!s.isBlank()&&s.length()<=max&&s.codePoints().noneMatch(c->c<32||c>=127&&c<=159||c>=0xd800&&c<=0xdfff))return s;
  throw new JSONException("Invalid map field");
 }
}
