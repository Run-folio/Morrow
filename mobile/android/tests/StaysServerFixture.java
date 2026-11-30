package com.morrovia.android;

import java.nio.file.Files;
import java.nio.file.Path;
import org.json.JSONObject;

/** Consume real normalized saved Stays data without exposing the original booking object. */
final class StaysServerFixture {
 public static void main(String[] args)throws Exception{
  var document=StaysReadModel.from(new JSONObject(Files.readString(Path.of(args[0]))),args[1],args[2]);
  if(document.stops().size()!=3||document.unmatchedStayCount()!=1)throw new AssertionError("Lost actual stop or legacy stay review");
  var first=document.stops().get(0);var last=document.stops().get(2);
  if(first.id().equals(last.id())||!first.name().equals(last.name())||first.stay()!=null||last.stay()==null||last.checkIn()==null
     ||!last.stay().name().equals("Second Tokyo guesthouse")||!last.stay().recordedBookingDetails()||last.stay().dateNeedsReview())
   throw new AssertionError("Repeated visit or safe saved-stay display was incorrect");
  System.out.println("PASS native saved Stays decoder shows the exact repeated visit, recorded details flag and unmatched review count.");
 }
}
