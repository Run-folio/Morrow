package com.morrovia.android;

import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeParseException;
import java.util.Locale;

/** The report must match the currently displayed saved trip revision, never just the destination. */
final class TransportDisplay {
 private static final DateTimeFormatter DATE=DateTimeFormatter.ofPattern("MMM d",Locale.UK);
 static boolean forCurrent(String receivedTrip,String receivedRevision,String trip,String revision){
  try{ApiContract.trip(trip);Instant.parse(revision);return trip.equals(receivedTrip)&&revision.equals(receivedRevision);}
  catch(RuntimeException malformed){return false;}
 }
 static boolean canRefresh(boolean busy,boolean fromMap,boolean hasSnapshot){return !busy&&(!fromMap||!hasSnapshot);}
 static String dateLabel(String date){
  if(date==null||date.isBlank())return "Date to confirm";
  try{return LocalDate.parse(date).format(DATE);}
  catch(DateTimeParseException invalid){return "Date to confirm";}
 }
 static String summary(String mode,String timing,String timingState){
  if(timing!=null&&!timing.isBlank()&&!"needs-checking".equals(timingState))return mode+" · "+timing+" total";
  return mode.equals("Transfer needs checking")?mode:mode+" · Timing to confirm";
 }
 static String bookingLabel(String mark){
  return switch(mark){
   case "booked"->"Booked";
   case "marked-by-you"->"Booked · marked by you";
   case "not-booked"->"Not booked";
   case "route-changed"->"Review booking";
   default->"";
  };
 }
 static String details(String timing,String booking){
  String tail=switch(timing){
   case "check-timetable"->"Check the current timetable before travelling.";
   case "check-service"->"Check that the service is running before travelling.";
   case "planning-estimate"->"This is a planning estimate, not a live schedule.";
   default->"Journey timing still needs confirming.";
  };
  if("route-changed".equals(booking))return "The route changed. Your previous booking details were kept for review. "+tail;
  return tail;
 }
 static String graphic(String mode){
  return switch(mode){
   case "train"->"train-front";
   case "flight"->"plane";
   case "road"->"car-front";
   case "ferry"->"ship";
   default->"route";
  };
 }
}
