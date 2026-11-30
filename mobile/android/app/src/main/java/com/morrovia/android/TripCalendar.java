package com.morrovia.android;

import java.time.LocalDate;
import java.time.Month;
import java.time.format.TextStyle;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;

/** Calendar chrome names ordinary civil dates; only a unique saved trip day is actionable. */
final class TripCalendar {
 private static final int WINDOW_DAYS=28;
 record Day(int number,LocalDate date){}
 record Cell(LocalDate date,Integer dayNumber){}
 record Page(String heading,List<List<Cell>> weeks){}
 private final List<Page> pages;
 private final Map<Integer,Integer> selection;
 private TripCalendar(List<Page> pages,Map<Integer,Integer> selection){this.pages=List.copyOf(pages);this.selection=Map.copyOf(selection);}
 int pageCount(){return pages.size();}
 int pageFor(int dayNumber){return pages.isEmpty()?-1:selection.getOrDefault(dayNumber,0);}
 Page page(int index){return pages.get(index);}

 static TripCalendar from(List<Day> input){
  var byDate=new HashMap<LocalDate,HashSet<Integer>>();var byNumber=new HashMap<Integer,HashSet<LocalDate>>();
  for(var day:input){
   if(day==null||day.number()<=0||day.date()==null||day.date().getYear()<1||day.date().getYear()>9999)continue;
   byDate.computeIfAbsent(day.date(),unused->new HashSet<>()).add(day.number());
   byNumber.computeIfAbsent(day.number(),unused->new HashSet<>()).add(day.date());
  }
  var accepted=new TreeMap<LocalDate,Integer>();
  byDate.forEach((date,numbers)->{
   if(numbers.size()!=1)return;
   int number=numbers.iterator().next();
   if(byNumber.get(number).size()==1)accepted.put(date,number);
  });
  if(accepted.isEmpty())return new TripCalendar(List.of(),Map.of());
  LocalDate anchor=monday(accepted.firstKey());
  var buckets=new TreeMap<Long,TreeMap<LocalDate,Integer>>();
  accepted.forEach((date,n)->{
   long slot=ChronoUnit.DAYS.between(anchor,date)/WINDOW_DAYS;
   buckets.computeIfAbsent(slot,unused->new TreeMap<>()).put(date,n);
  });
  var pages=new ArrayList<Page>();var selection=new HashMap<Integer,Integer>();
  for(var saved:buckets.values()){
   LocalDate first=saved.firstKey(),last=saved.lastKey(),week=monday(first);
   var weeks=new ArrayList<List<Cell>>();
   while(!week.isAfter(last)){
    var cells=new ArrayList<Cell>(7);
    for(int offset=0;offset<7;offset++){
     LocalDate date=week.plusDays(offset);cells.add(new Cell(date,saved.get(date)));
    }
    weeks.add(List.copyOf(cells));week=week.plusDays(7);
   }
   int index=pages.size();
   saved.values().forEach(number->selection.put(number,index));
   pages.add(new Page(title(first,last),List.copyOf(weeks)));
  }
  return new TripCalendar(pages,selection);
 }
 private static LocalDate monday(LocalDate date){return date.minusDays(date.getDayOfWeek().getValue()-1L);}
 private static String month(Month month){return month.getDisplayName(TextStyle.FULL,Locale.UK);}
 private static String title(LocalDate first,LocalDate last){
  String begin=month(first.getMonth()),end=month(last.getMonth());
  if(first.getYear()!=last.getYear())return begin+" "+first.getYear()+"–"+end+" "+last.getYear();
  return (first.getMonth()==last.getMonth()?end:begin+"–"+end)+" "+last.getYear();
 }
}
