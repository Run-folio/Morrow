package com.morrovia.android;

import javax.crypto.KeyGenerator;
import java.security.GeneralSecurityException;
import org.json.JSONObject;

final class StayPlanJournalTest {
 public static void main(String[] args)throws Exception{
  var scope=new MobileStayPlan.Scope("2026-11-29T01:02:03.000Z","stop-a","2027-03-01","2027-03-03",2);
  var candidate=new StayChoicesReadModel.Candidate("osm-2","Actual Guesthouse","East entrance",new StayChoicesReadModel.Point(100,25),"abc."+"a".repeat(43));
  var command=MobileStayPlan.request(scope,candidate);
  var body=new JSONObject(command.body());
  if(!body.getString("selectionToken").equals(candidate.selectionToken())||body.has("coordinates")||body.has("name")||body.getInt("travellers")!=2)
   throw new AssertionError("Only the exact scoped signed command should be posted");
  var generator=KeyGenerator.getInstance("AES");generator.init(256);var key=generator.generateKey();
  byte[] packed=StayPlanJournal.seal(command,"owner-a","trip-a",key);
  if(!command.equals(StayPlanJournal.open(packed,"owner-a","trip-a",key)))throw new AssertionError("Did not preserve exact original request");
  try{StayPlanJournal.open(packed,"owner-b","trip-a",key);throw new AssertionError("Accepted another owner");}catch(GeneralSecurityException expected){}
  try{StayPlanJournal.open(packed,"owner-a","trip-b",key);throw new AssertionError("Accepted another trip");}catch(GeneralSecurityException expected){}
  packed[packed.length-1]^=1;
  try{StayPlanJournal.open(packed,"owner-a","trip-a",key);throw new AssertionError("Did not reject changed ciphertext");}catch(GeneralSecurityException expected){}
  System.out.println("PASS exact mapped stay retry, owner/trip AES-GCM binding and tampered journal rejection.");
 }
}
