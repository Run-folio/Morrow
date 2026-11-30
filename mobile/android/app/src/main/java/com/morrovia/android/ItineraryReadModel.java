package com.morrovia.android;

import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** Local, read-only projection of an already owner-verified saved document. */
record ItineraryReadModel(List<Day> days,boolean datesNeedReview,List<PersonalPlan.Saved> unplaced){
 private static final DateTimeFormatter DATE=DateTimeFormatter.ofPattern("EEE, d MMM",Locale.UK);
 private static final Set<String> PARTS=Set.of("morning","midday","afternoon","evening");
 private static final Set<String> TITLED_IDEAS=Set.of("destination-highlight","personalised-recommendation","live-provider-inventory","traveller-visit-intent");
 record Plan(String title,String part,String time,boolean reference){}
 record PlaceDay(PersonalPlan.Target target,String name){}
 record Day(int number,LocalDate date,List<String> destinations,List<String> outline,List<Plan> plans,List<String> notes,List<PlaceDay> targets,List<PersonalPlan.Saved> personal){
  String dateLabel(){return date.format(DATE)+" · Day "+number;}
 }
 private static final class Builder{
  final int number;final LocalDate date;
  final Map<String,String> destinations=new LinkedHashMap<>();
  final Set<String> outline=new LinkedHashSet<>();
  final List<Plan> plans=new ArrayList<>();
  final List<JSONObject> sourceRows=new ArrayList<>();
  final List<PlaceDay> targets=new ArrayList<>();
  final List<PersonalPlan.Saved> personal=new ArrayList<>();
  Builder(int number,LocalDate date){this.number=number;this.date=date;}
  Day freeze(List<String> notes){return new Day(number,date,List.copyOf(destinations.values()),List.copyOf(outline),List.copyOf(plans),notes,List.copyOf(targets),personal.stream().sorted(java.util.Comparator.comparing(p->p.fields().startsAt())).collect(java.util.stream.Collectors.toUnmodifiableList()));}
 }
 private record Entry(Builder day,String stopId){}

 static ItineraryReadModel from(JSONObject trip)throws JSONException{
  LocalDate start=date(trip.opt("startDate")),end=date(trip.opt("endDate"));
  var personal=PersonalPlan.savedIn(trip);
  if(start==null||end==null||end.isBefore(start))return new ItineraryReadModel(List.of(),true,personal);
  var source=trip.getJSONArray("planItems");
  if(source.length()>1500)throw new JSONException("Unexpected itinerary size");
  var stops=new HashMap<String,String>();var rows=trip.optJSONArray("stops");
  if(rows!=null)for(int i=0;i<rows.length();i++){
   JSONObject row=rows.optJSONObject(i);
   if(row==null)continue;
   String name=label(row.opt("name"));Object rawId=row.opt("id");
   if(rawId instanceof String key&&PersonalPlan.identifier(key)&&name!=null)stops.putIfAbsent(key,name);
  }
  var days=new TreeMap<Integer,Builder>();var byId=new HashMap<String,Entry>();
  var ambiguous=new HashSet<String>();boolean review=false;
  for(int i=0;i<source.length();i++){
   JSONObject row=source.optJSONObject(i);
   if(row==null){review=true;continue;}
   String id=label(row.opt("id")),stop=label(row.opt("stopId"));int n=number(row.opt("dayNumber"));LocalDate when=date(row.opt("date"));
   if(!PersonalPlan.identifier(id)||!id.equals(row.opt("id"))||n<1||when==null||when.isAfter(end)||!when.equals(start.plusDays(n-1L))){review=true;continue;}
   if(ambiguous.contains(id))continue;
   if(byId.containsKey(id)){review=true;byId.remove(id);ambiguous.add(id);continue;}
   Builder day=days.computeIfAbsent(n,unused->new Builder(n,when));byId.put(id,new Entry(day,stop));
   if(stop!=null&&stops.containsKey(stop))day.destinations.putIfAbsent(stop,stops.get(stop));
   String title=label(row.opt("title"));
   if(title!=null)day.outline.add(title);
   day.sourceRows.add(row);
  }
  var targetDays=new HashMap<PersonalPlan.Target,Builder>();
  for(var day:days.values())for(var row:day.sourceRows){
   String id=row.optString("id");
   if(!byId.containsKey(id)||!(row.opt("stopId") instanceof String stop)||!PersonalPlan.identifier(stop)||!stops.containsKey(stop))continue;
   var target=new PersonalPlan.Target(id,stop,day.date.toString());
   day.targets.add(new PlaceDay(target,stops.get(stop)));targetDays.put(target,day);
  }
  var unplaced=new ArrayList<PersonalPlan.Saved>();
  for(var p:personal){
   Builder target=targetDays.get(p.target());
   if(target==null)unplaced.add(p);else target.personal.add(p);
  }
  JSONObject brief=trip.optJSONObject("brief");
  JSONArray ideas=brief==null?null:brief.optJSONArray("itineraryIdeas");
  var ideaIds=new HashSet<String>();
  if(ideas!=null)for(int i=0;i<ideas.length();i++){
   JSONObject idea=ideas.optJSONObject(i);if(idea==null)continue;
   String key=label(idea.opt("id")),day=label(idea.opt("dayId")),stop=label(idea.opt("stopId"));
   Entry recorded=byId.get(day);
   if(key==null||recorded==null||stop==null||!stops.containsKey(stop)||!stop.equals(recorded.stopId()))continue;
   String kind=idea.optString("source");
   boolean reference=kind.equals("google-place-reference");
   if(reference&&"stay".equals(idea.optString("category")))continue;
   String title=reference?"Saved place":TITLED_IDEAS.contains(kind)?label(idea.opt("title")):null;
   if(title!=null&&ideaIds.add(key)){
    String time=reference?null:clock(idea.opt("startsAt"));
    String group=!reference&&isFullDay(idea)?null:time!=null?partForClock(time):part(idea.opt("dayPart"));
    recorded.day().plans.add(new Plan(title,group,time,reference));
   }
  }
  JSONObject notes=brief==null?null:brief.optJSONObject("dayNotes"),custom=brief==null?null:brief.optJSONObject("customActivities");
  var result=new ArrayList<Day>();
  for(var day:days.values()){
   String key=Integer.toString(day.number);
   var plannedTitles=new HashSet<String>();
   for(var idea:day.plans)if(!idea.reference())plannedTitles.add(normalized(idea.title()));
   for(String activity:readStrings(custom==null?null:custom.optJSONArray(key))){
    if(!plannedTitles.contains(normalized(activity)))day.plans.add(new Plan(activity,authoredPart(day,activity),null,false));
   }
   result.add(day.freeze(readStrings(notes==null?null:notes.optJSONArray(key))));
  }
  return new ItineraryReadModel(List.copyOf(result),review,List.copyOf(unplaced));
 }
 private static String authoredPart(Builder day,String title){
  String expected=normalized(title),value=null;int matches=0;
  for(var row:day.sourceRows){
   var notes=row.optJSONArray("notes");var parts=row.optJSONArray("noteDayParts");
   if(notes==null)continue;
   for(int i=0;i<notes.length();i++){
    String note=label(notes.opt(i));
    if(note==null||!normalized(note).equals(expected))continue;
    if(++matches>1)return null;
    value=parts==null?null:part(parts.opt(i));
   }
  }
  return value;
 }
 private static List<String> readStrings(JSONArray rows){
  if(rows==null)return List.of();
  var out=new ArrayList<String>();
  for(int i=0;i<rows.length();i++){String value=label(rows.opt(i));if(value!=null)out.add(value);}
  return List.copyOf(out);
 }
 private static String normalized(String value){return value.trim().replaceAll("\\s+"," ").toLowerCase(Locale.ROOT);}
 private static String label(Object value){return value instanceof String s&&!s.isBlank()&&s.length()<=4000?s.trim():null;}
 private static int number(Object value){return value instanceof Number n&&n.intValue()>0&&n.doubleValue()==n.intValue()?n.intValue():0;}
 private static String part(Object value){
  return value instanceof String s&&PARTS.contains(s)?(s.equals("midday")?"afternoon":s):null;
 }
 // Same three read-time bands as composeItineraryDayForPlanning on web.
 private static String partForClock(String time){
  int hour=Integer.parseInt(time.substring(0,2));
  return hour<6||hour>=17?"evening":hour<12?"morning":"afternoon";
 }
 private static boolean isFullDay(JSONObject idea){
  var meta=idea.optJSONObject("providerMetadata");var duration=meta==null?null:meta.optJSONObject("duration");
  if(duration==null)return false;
  double fixed=positive(duration.opt("fixedMinutes"));if(fixed>0)return fixed>=480;
  double from=positive(duration.opt("fromMinutes")),to=positive(duration.opt("toMinutes"));
  return from>=480&&(to==0||to>=from);
 }
 private static double positive(Object input){
  return input instanceof Number n&&Double.isFinite(n.doubleValue())&&n.doubleValue()>0?n.doubleValue():0;
 }
 private static String clock(Object value){return value instanceof String s&&s.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]")?s:null;}
 private static LocalDate date(Object value){
  if(!(value instanceof String s)||!s.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}"))return null;
  try{return LocalDate.parse(s);}catch(DateTimeParseException invalid){return null;}
 }
}
