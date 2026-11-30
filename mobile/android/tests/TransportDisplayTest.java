package com.morrovia.android;

final class TransportDisplayTest {
 private static final String ORIGINAL="2026-11-28T13:30:00.000Z", UPDATED="2026-11-28T13:30:00.001Z";
 private static void check(boolean pass,String label){if(!pass)throw new AssertionError(label);}
 public static void main(String[] args){
  check(TransportDisplay.forCurrent("trip-one",ORIGINAL,"trip-one",ORIGINAL),"exact saved document only");
  check(!TransportDisplay.forCurrent("trip-two",ORIGINAL,"trip-one",ORIGINAL),"different trip never displayed");
  check(!TransportDisplay.forCurrent("trip-one",UPDATED,"trip-one",ORIGINAL),"new cloud version requires reopen");
  check(!TransportDisplay.forCurrent("trip-one","not-valid","trip-one","not-valid"),"malformed revisions never match");
  check(!TransportDisplay.forCurrent(null,ORIGINAL,"trip-one",ORIGINAL),"missing trip never displayed");
  check(TransportDisplay.dateLabel("2027-11-01").equals("Nov 1"),"actual route date is local calendar not timezone-converted");
  check(TransportDisplay.dateLabel("2027-02-29").equals("Date to confirm"),"invalid dates are not approximated");
  check(TransportDisplay.details("check-timetable","marked-by-you").contains("Check the current timetable"),"a manual booking mark never verifies the timetable");
  check(TransportDisplay.details("check-service","route-changed").startsWith("The route changed"),"kept booking needs distinct review");
  check(TransportDisplay.bookingLabel("marked-by-you").equals("Booked · marked by you"),"manual mark cannot be confused with an independent booking confirmation");
  check(TransportDisplay.bookingLabel("not-applicable").isEmpty(),"no booked/unbooked claim without a meaningful marker");
  check(TransportDisplay.bookingLabel("unknown-future-state").isEmpty(),"unknown status is not promoted");
  check(TransportDisplay.summary("Rail","~3h 15m","check-timetable").equals("Rail · ~3h 15m total"),"estimation qualifier is preserved");
  check(TransportDisplay.summary("Road",null,"needs-checking").equals("Road · Timing to confirm"),"unknown timing cannot show a made-up duration");
  check(TransportDisplay.canRefresh(false,true,false),"a connection opened from Map can refresh after a failed read");
  check(!TransportDisplay.canRefresh(false,true,true),"a current Map snapshot doesn't need another refresh control");
  check(!TransportDisplay.canRefresh(true,true,false),"don't retry an unsettled request");
  System.out.println("17 native Transport display and saved-revision checks passed.");
 }
}
