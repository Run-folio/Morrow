package com.morrovia.android;

import java.nio.file.Files;
import java.nio.file.Path;
import org.json.JSONObject;

final class ItineraryReadModelTest {
 private static final String FIXTURE="""
 {"startDate":"2027-03-03","endDate":"2027-03-08",
  "stops":[{"id":"id-first","name":"Tokyo"},{"id":"id-again","name":"Tokyo"},{"id":"id-kyoto","name":"Kyoto"}],
  "planItems":[
   {"id":"later","stopId":"id-again","dayNumber":4,"date":"2027-03-06","title":"Second visit"},
   {"id":"one","stopId":"id-first","dayNumber":1,"date":"2027-03-03","title":"Arrive in Tokyo",
    "notes":["Generated suggestion","Visit garden"],"noteDayParts":["morning","afternoon"]},
   {"id":"stale","stopId":"id-kyoto","dayNumber":1,"date":"2026-03-03","title":"Stale generated title"}],
  "brief":{
   "dayNotes":{"1":["Meet my cousin"],"2":["Orphan day note"]},
   "customActivities":{"1":["Visit garden"]},
   "itineraryIdeas":[
    {"id":"real","stopId":"id-first","dayId":"one","source":"traveller-visit-intent","title":"Tea","startsAt":"16:00","dayPart":"afternoon"},
    {"id":"clock","stopId":"id-first","dayId":"one","source":"traveller-visit-intent","title":"Museum","startsAt":"25:10"},
    {"id":"wrong-occurrence","stopId":"id-again","dayId":"one","source":"traveller-visit-intent","title":"Must not be attached"},
    {"id":"reference","stopId":"id-first","dayId":"one","source":"google-place-reference","providerReference":{"placeId":"private-id"}},
    {"id":"bad-date","stopId":"id-kyoto","dayId":"stale","source":"traveller-visit-intent","title":"Stale idea"},
    {"id":"want","stopId":"id-first","source":"traveller-visit-intent","title":"Not assigned"}
  ]}}
 """;
 private static void check(boolean pass,String label){if(!pass)throw new AssertionError(label);}
 public static void main(String[] args)throws Exception{
  var fixture=new JSONObject(FIXTURE);var model=ItineraryReadModel.from(fixture);
  check(model.days().size()==2&&model.datesNeedReview(),"omit and flag invalid dated entries");
  var first=model.days().get(0);var later=model.days().get(1);
  check(first.number()==1&&later.number()==4,"chronological but don't invent days 2 and 3");
  check(first.dateLabel().equals("Wed, 3 Mar · Day 1"),"calendar dates stay local");
  check(first.destinations().size()==1&&later.destinations().get(0).equals("Tokyo"),"repeated visits remain independent");
  check(first.outline().equals(java.util.List.of("Arrive in Tokyo")),"workspace outline is not a booked item");
  check(first.notes().equals(java.util.List.of("Meet my cousin")),"private saved notes in a separate section");
  check(first.plans().size()==4,"explicit idea reference, unknown-time idea and authored activity are listed");
  check(first.plans().stream().anyMatch(p->"Visit garden".equals(p.title())&&"afternoon".equals(p.part())&&p.time()==null),"display only the confirmed broad part");
  check(first.plans().stream().anyMatch(p->"Tea".equals(p.title())&&"16:00".equals(p.time())),"explicit clock preserved");
  check(first.plans().stream().anyMatch(p->"Museum".equals(p.title())&&p.time()==null&&p.part()==null),"bad clock doesn't make an appointment");
  check(first.plans().stream().anyMatch(p->p.reference()&&"Saved place".equals(p.title())),"unresolved place has no fabricated name");
  check(!model.toString().contains("private-id")&&!model.toString().contains("Generated suggestion"),"don't expose provider IDs or call loose generated notes scheduled");
  check(later.notes().isEmpty()&&later.plans().isEmpty(),"nothing leaks into a second visit");
  check(ItineraryReadModel.from(fixture.put("endDate","2027-02-30")).days().isEmpty(),"malformed trip range won't match invalid days");
  var revised=new JSONObject(FIXTURE);
  var ideas=revised.getJSONObject("brief").getJSONArray("itineraryIdeas");
  ideas.put(new JSONObject().put("id","evening").put("stopId","id-first").put("dayId","one").put("source","traveller-visit-intent").put("title","Evening dinner").put("startsAt","19:00").put("dayPart","morning"));
  ideas.put(new JSONObject().put("id","full-day").put("stopId","id-first").put("dayId","one").put("source","live-provider-inventory").put("title","Full-day hike").put("startsAt","07:00").put("dayPart","morning")
    .put("providerMetadata",new JSONObject().put("duration",new JSONObject().put("fixedMinutes",490))));
  ideas.put(new JSONObject().put("id","stay").put("stopId","id-first").put("dayId","one").put("source","google-place-reference").put("category","stay"));
  var amended=ItineraryReadModel.from(revised).days().get(0).plans();
  check(amended.stream().anyMatch(p->p.title().equals("Evening dinner")&&"evening".equals(p.part())&&"19:00".equals(p.time())),"explicit clock overrides a contradictory broad period");
  check(amended.stream().anyMatch(p->p.title().equals("Full-day hike")&&p.part()==null),"full-day evidence never fits into a single period");
  check(amended.stream().filter(ItineraryReadModel.Plan::reference).count()==1,"stay references must not become activities");
  if(args.length==1){
   var real=ItineraryReadModel.from(new JSONObject(Files.readString(Path.of(args[0]))));
   check(real.days().size()==7&&!real.datesNeedReview(),"read all seven dates from real saved trip handler");
   check(real.days().get(0).notes().equals(java.util.List.of("Disposable route note")),"read actual saved note");
   check(real.days().get(0).plans().size()==1&&real.days().get(0).plans().get(0).title().equals("Disposable river walk"),"real saved activity remains identical");
   check(real.days().stream().skip(1).allMatch(day->day.plans().isEmpty()),"generated saved outline is not authored appointments");
   var timed=real.days().stream().skip(1).flatMap(day->day.personal().stream()).collect(java.util.stream.Collectors.toList());
   check(timed.size()==1&&timed.get(0).fields().title().equals("Disposable evening hike")&&"19:45".equals(timed.get(0).fields().startsAt())
     &&"North gate".equals(timed.get(0).fields().location())&&"Bring two lights".equals(timed.get(0).fields().notes()),"real saved personal-plan view reopens all exact fields, not an outline or estimate");
   var calendar=TripCalendar.from(real.days().stream().map(day->new TripCalendar.Day(day.number(),day.date())).collect(java.util.stream.Collectors.toList()));
   check(calendar.pageCount()==1&&calendar.page(0).weeks().stream().flatMap(java.util.List::stream).filter(cell->cell.dayNumber()!=null).count()==7,"calendar opens only real dates from the owned trip");
   for(var day:real.days())check(calendar.page(calendar.pageFor(day.number())).weeks().stream().flatMap(java.util.List::stream).anyMatch(cell->cell.date().equals(day.date())&&Integer.valueOf(day.number()).equals(cell.dayNumber())),"select the exact saved day, including repeated places");
   System.out.println("PASS Native itinerary model read all seven days and the persisted timed personal plan from an authorized disposable trip.");
  }
  System.out.println("17 native Itinerary evidence and date checks passed.");
 }
}
