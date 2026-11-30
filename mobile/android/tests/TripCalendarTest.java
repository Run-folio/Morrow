package com.morrovia.android;

import java.time.LocalDate;
import java.util.List;

final class TripCalendarTest {
 private static TripCalendar.Day day(int n,String date){return new TripCalendar.Day(n,LocalDate.parse(date));}
 private static void check(boolean b,String name){if(!b)throw new AssertionError(name);}
 public static void main(String[]x){
  var actual=TripCalendar.from(List.of(day(1,"2026-10-27"),day(5,"2026-10-31"),day(9,"2026-11-04")));
  var page=actual.page(0);
  check(actual.pageCount()==1&&actual.pageFor(5)==0,"compact same-window itinerary");
  check(page.heading().equals("October–November 2026"),"month labels use actual dates");
  check(page.weeks().size()==2&&page.weeks().get(0).get(0).date().equals(LocalDate.parse("2026-10-26")),"weeks run Monday to Sunday");
  check(page.weeks().stream().flatMap(List::stream).filter(c->c.dayNumber()!=null).count()==3,"only saved dates are selectable");
  check(page.weeks().get(0).get(3).dayNumber()==null,"no fabricated day in a gap");
  check(page.weeks().get(1).get(2).dayNumber()==9,"same canonical day number returned");
  var distant=TripCalendar.from(List.of(day(1,"2027-01-01"),day(100,"2027-04-10")));
  check(distant.pageCount()==2&&distant.pageFor(100)==1,"long gaps do not create empty intermediate pages");
  check(distant.page(1).weeks().size()==1,"no oversized distant page");
  var year=TripCalendar.from(List.of(day(1,"2026-12-29"),day(7,"2027-01-04")));
  check(year.page(0).heading().equals("December 2026–January 2027"),"both years are explicit across New Year");
  var ambiguous=TripCalendar.from(List.of(day(1,"2026-10-27"),day(1,"2026-10-28"),day(2,"2026-10-29")));
  check(ambiguous.page(0).weeks().stream().flatMap(List::stream).noneMatch(c->Integer.valueOf(1).equals(c.dayNumber())),"duplicate conflicting number never opens the wrong date");
  check(TripCalendar.from(List.of()).pageFor(1)==-1,"empty model has no selection");
  System.out.println("11 Android Trip Calendar date, selection and bounds tests passed.");
 }
}
