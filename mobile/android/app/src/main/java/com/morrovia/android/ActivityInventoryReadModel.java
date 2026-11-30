package com.morrovia.android;

import java.net.URI;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;

/** Read-only listing facts bound to one saved day, stop occurrence and revision. */
record ActivityInventoryReadModel(String tripId,String revision,String dayId,String stopId,String date,
        String availability,String state,boolean retryable,List<Activity> activities) {
 private static final Set<String> STATES=Set.of("ready","empty","incomplete","unavailable","identity-required");
 private static final Set<String> CURRENCIES=Set.of("GBP","USD","EUR","AUD","CAD","NZD","CHF","JPY");
 private static final Pattern NOT_A_PHOTO=Pattern.compile("(?:^|[\\s/_.-])(?:route[-_ ]?map|map|diagram|floor[-_ ]?plan|plan|screenshot|screen[-_ ]?shot|schematic|chart)(?:[\\s/_.-]|$)",Pattern.CASE_INSENSITIVE);
 private static final Pattern ID=Pattern.compile("[A-Za-z0-9_-]{1,80}");
 private static final Pattern TOKEN=Pattern.compile("[A-Za-z0-9_-]+\\.[A-Za-z0-9_-]{43}");

 record Duration(Double fixedMinutes,Double fromMinutes,Double toMinutes){}
 record IndicativePrice(double amount,String currency){}
 record Activity(String id,String source,String title,String searchArea,String description,URI image,Duration duration,
                 IndicativePrice indicativePrice,Double rating,Integer reviewCount,String checkedAt,String selectionToken){
  boolean canSelect(){return selectionToken!=null;}
  @Override public String toString(){return "A Viator listing (private selection)";}
 }
 @Override public String toString(){return "Viator activity inventory: "+state;}

 static ActivityInventoryReadModel from(JSONObject doc,String tripId,String revision,String dayId,String stopId,String date)throws JSONException{
  if(doc==null||!TransportDisplay.forCurrent(text(doc,"tripId",100),text(doc,"revision",128),tripId,revision))throw new JSONException("Activities do not match the saved trip");
  try{
   PersonalPlan.revision(revision);
   var target=new PersonalPlan.Target(text(doc,"dayId",240),text(doc,"stopId",240),text(doc,"date",10));
   if(!target.equals(new PersonalPlan.Target(dayId,stopId,date)))throw new JSONException("Activities do not match the saved day");
  }catch(IllegalArgumentException invalid){throw new JSONException("Invalid activity target");}
  String available=text(doc,"availability",30), state=text(doc,"state",30);
  if(!"not-checked".equals(available)||!STATES.contains(state))throw new JSONException("Invalid activity evidence state");
  Object retryable=doc.has("retryable")?doc.get("retryable"):Boolean.FALSE;
  if(!(retryable instanceof Boolean retry))throw new JSONException("Invalid activity retry policy");
  var raw=doc.getJSONArray("activities");
  if(raw.length()>8||"ready".equals(state)!=(raw.length()>0))throw new JSONException("Activity list does not match its state");
  var results=new ArrayList<Activity>();var ids=new HashSet<String>();
  for(int i=0;i<raw.length();i++){
   var item=raw.getJSONObject(i);String id=text(item,"id",80), source=text(item,"source",30), checked=text(item,"checkedAt",40);
   if(!ID.matcher(id).matches()||!ids.add(id)||!"viator".equals(source))throw new JSONException("Invalid provider listing");
   try{PersonalPlan.revision(checked);}catch(IllegalArgumentException invalid){throw new JSONException("Invalid provider observation");}
   String token=item.has("selectionToken")?text(item,"selectionToken",6000):null;
   if(token!=null&&!TOKEN.matcher(token).matches())throw new JSONException("Invalid activity selection capability");
   Double reviews=item.has("reviewCount")?number(item,"reviewCount",0,10_000_000):null;
   if(reviews!=null&&reviews.doubleValue()!=reviews.intValue())throw new JSONException("Invalid review count");
   results.add(new Activity(id,source,text(item,"title",180),text(item,"searchArea",180),
      item.has("description")?text(item,"description",300):null,reviewedImage(item.opt("image")),
      item.has("duration")?duration(item.getJSONObject("duration")):null,
      item.has("indicativePrice")?price(item.getJSONObject("indicativePrice")):null,
      item.has("rating")?number(item,"rating",0,5):null,reviews==null?null:reviews.intValue(),checked,token));
  }
  return new ActivityInventoryReadModel(tripId,revision,dayId,stopId,date,available,state,retry,List.copyOf(results));
 }
 private static Duration duration(JSONObject value)throws JSONException{
  if(value.has("fixedMinutes")&&value.length()==1)return new Duration(number(value,"fixedMinutes",1,43200),null,null);
  if(value.length()==2&&value.has("fromMinutes")&&value.has("toMinutes")){
   double from=number(value,"fromMinutes",1,43200);return new Duration(null,from,number(value,"toMinutes",from,43200));
  }
  throw new JSONException("Invalid listing duration");
 }
 private static IndicativePrice price(JSONObject value)throws JSONException{
  String currency=text(value,"currency",3);
  if(!CURRENCIES.contains(currency)||value.length()!=2)throw new JSONException("Invalid indicative price");
  return new IndicativePrice(number(value,"amount",0,1_000_000),currency);
 }
 private static double number(JSONObject value,String key,double min,double max)throws JSONException{
  if(value.get(key) instanceof Number n){
   double v=n.doubleValue();if(Double.isFinite(v)&&v>=min&&v<=max)return v;
  }
  throw new JSONException("Invalid listing number");
 }
 private static String text(JSONObject value,String key,int limit)throws JSONException{
  if(value.get(key) instanceof String s&&safe(s,limit))return s;
  throw new JSONException("Invalid listing field");
 }
 private static boolean safe(String s,int max){
  return !s.isBlank()&&s.equals(PersonalPlan.trim(s))&&PersonalPlan.allowed(s,max,false);
 }
 static URI reviewedImage(Object value){
  if(!(value instanceof String text)||!safe(text,1500)||!text.startsWith("https://"))return null;
  try{
   URI uri=URI.create(text);
   String host=uri.getHost(),path=uri.getPath();
   if(host==null||uri.getRawUserInfo()!=null||uri.getPort()!=-1||uri.getRawFragment()!=null||path==null||
       path.isBlank()||path.indexOf('\\')>=0||path.chars().anyMatch(c->c<32||c==127)||NOT_A_PHOTO.matcher(path).find())return null;
   host=host.toLowerCase(Locale.ROOT);
   if(host.equals("tacdn.com")||host.endsWith(".tacdn.com")||host.equals("tripadvisor.com")||host.endsWith(".tripadvisor.com"))return uri;
  }catch(IllegalArgumentException invalid){}
  return null;
 }
}
