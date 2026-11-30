package com.morrovia.android;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Arrays;
import javax.crypto.spec.SecretKeySpec;

final class MobileActivityAddTest{
 private static final String OWNER="owner-test",TRIP="trip-test";
 private static final String REV="2026-11-29T16:00:00.000Z",NEXT="2026-11-29T16:01:00.000Z",LATER="2026-11-29T16:02:00.000Z";
 private static final String OP="38400000-8cf0-41bd-b23e-e3705fdd4e01",OTHER="38400000-8cf0-41bd-b23e-e3705fdd4e02";
 private static final String TITLE="Gold Leaf Crafting",PRODUCT="VIATOR-23";
 private static final String TOKEN="testcapsule."+"AAAA".repeat(10)+"AAA";
 private static final PersonalPlan.Target TARGET=new PersonalPlan.Target("day-two","tokyo-second","2027-03-11");
 private static int checks;
 private interface Attempt{void run()throws Exception;}
 private static void check(boolean condition,String reason){if(!condition)throw new AssertionError(reason);++checks;}
 private static void rejected(String why,Attempt run)throws Exception{
  try{run.run();throw new AssertionError(why);}catch(JSONException|IOException|IllegalArgumentException|GeneralSecurityException expected){++checks;}
 }
 private static JSONObject reply(String outcome)throws JSONException{
  JSONObject idea=new JSONObject().put("id","idea-token-holder").put("source","live-provider-inventory").put("category","activity")
   .put("title",TITLE).put("provider","viator").put("providerProductId",PRODUCT).put("placeId","viator:"+PRODUCT).put("dayId",TARGET.dayId())
   .put("stopId",TARGET.stopId()).put("dayPart",JSONObject.NULL).put("mobilePlacementOperationId",OP);
  JSONObject brief=new JSONObject().put("itineraryIdeas",new JSONArray().put(new JSONObject(idea.toString())));
  JSONObject savedDay=new JSONObject().put("id",TARGET.dayId()).put("stopId",TARGET.stopId()).put("date",TARGET.date()).put("dayNumber",2);
  JSONObject trip=new JSONObject().put("id",TRIP).put("ownerId",OWNER).put("updatedAt",NEXT).put("schemaVersion",2)
   .put("startDate","2027-03-10").put("endDate","2027-03-12").put("planItems",new JSONArray().put(savedDay))
   .put("stops",new JSONArray().put(new JSONObject().put("id",TARGET.stopId()))).put("brief",brief);
  return new JSONObject().put("outcome",outcome).put("operationId",OP).put("trip",trip).put("idea",idea);
 }
 private static JSONObject savedIdea(JSONObject ack)throws JSONException{return ack.getJSONObject("trip").getJSONObject("brief").getJSONArray("itineraryIdeas").getJSONObject(0);}
 private static JSONObject day(JSONObject ack)throws JSONException{return ack.getJSONObject("trip").getJSONArray("planItems").getJSONObject(0);}
 public static void main(String[] args)throws Exception{
  var command=MobileActivityAdd.request(OP,REV,TARGET,PRODUCT,TITLE,TOKEN);
  JSONObject body=new JSONObject(command.body());
  check(body.length()==5&&OP.equals(body.get("operationId"))&&REV.equals(body.get("expectedRevision"))
   &&TARGET.stopId().equals(body.get("stopId"))&&TARGET.date().equals(body.get("date"))&&TOKEN.equals(body.get("selectionToken"))
   &&!body.has("dayId")&&!body.has("dayPart")&&!body.has("title"),"Only signed add input and exact placement, never client listing facts");
  check(command.matches(REV,TARGET)&&!command.matches(NEXT,TARGET),"Fresh retry context never silently rebased");
  check(!command.toString().contains(TOKEN)&&!command.toString().contains(TITLE),"Command string does not expose pending secrets");
  rejected("Unrecognized provider selection token accepted",()->MobileActivityAdd.request(OP,REV,TARGET,PRODUCT,TITLE,"user-supplied url"));
  rejected("Malformed operation ID accepted",()->MobileActivityAdd.request("bad-op",REV,TARGET,PRODUCT,TITLE,TOKEN));
  rejected("Unsupported native URL day segment accepted",()->MobileActivityAdd.request(OP,REV,new PersonalPlan.Target("day/other",TARGET.stopId(),TARGET.date()),PRODUCT,TITLE,TOKEN));
  rejected("Oversize selection accepted",()->MobileActivityAdd.request(OP,REV,TARGET,PRODUCT,TITLE,"x".repeat(6000)+TOKEN));

  var r=reply("added");
  var receipt=MobileActivityAdd.ack(201,r,command,TRIP,OWNER,REV);
  check(receipt.proves(OWNER,TRIP,command)&&receipt.trip().getString("updatedAt").equals(NEXT),"Matching POST and canonical placement prove add");
  check(MobileActivityAdd.ack(200,reply("already-saved"),command,TRIP,OWNER,NEXT).proves(OWNER,TRIP,command),"Exact retained receipt at current revision");
  check(!receipt.proves("wrong",TRIP,command)&&!receipt.proves(OWNER,"different-trip",command),"Receipt scoped to owner and trip");
  r.getJSONObject("trip").put("ownerId","someone-else");
  check(OWNER.equals(receipt.trip().get("ownerId")),"Response changes cannot mutate verified receipt");
  receipt.trip().put("ownerId","someone-else");
  check(OWNER.equals(receipt.trip().get("ownerId")),"Receipt trip copies cannot be poisoned by caller");
  rejected("Mismatched status/outcome acknowledged",()->MobileActivityAdd.ack(200,reply("added"),command,TRIP,OWNER,REV));
  rejected("Plain GET accepted as add proof",()->MobileActivityAdd.ack(200,reply("added").getJSONObject("trip"),command,TRIP,OWNER,REV));
  rejected("Different operation ID acknowledged",()->MobileActivityAdd.ack(201,reply("added").put("operationId",OTHER),command,TRIP,OWNER,REV));
  rejected("Older result overwrote latest known revision",()->MobileActivityAdd.ack(201,reply("added"),command,TRIP,OWNER,LATER));
  rejected("Another owner acknowledged",()->MobileActivityAdd.ack(201,reply("added"),command,TRIP,"wrong-owner",REV));
  var stale=reply("added");stale.getJSONObject("trip").put("updatedAt",REV);
  rejected("Unchanged revision acknowledged",()->MobileActivityAdd.ack(201,stale,command,TRIP,OWNER,REV));
  var wrongDate=reply("added");day(wrongDate).put("date","2027-03-12");
  rejected("Wrong stop occurrence date acknowledged",()->MobileActivityAdd.ack(201,wrongDate,command,TRIP,OWNER,REV));
  var wrongDay=reply("added");savedIdea(wrongDay).put("dayId","other-day");
  rejected("Top-level proof mismatched canonical day",()->MobileActivityAdd.ack(201,wrongDay,command,TRIP,OWNER,REV));
  var duplicateDay=reply("added");duplicateDay.getJSONObject("trip").getJSONArray("planItems").put(new JSONObject(day(duplicateDay).toString()));
  rejected("Ambiguous day ID accepted",()->MobileActivityAdd.ack(201,duplicateDay,command,TRIP,OWNER,REV));
  var wrongMarker=reply("added");savedIdea(wrongMarker).put("mobilePlacementOperationId",OTHER);
  rejected("Canonical idea not linked to this exact operation",()->MobileActivityAdd.ack(201,wrongMarker,command,TRIP,OWNER,REV));
  var placed=reply("added");savedIdea(placed).put("dayPart","morning");
  rejected("Slotted activity accepted for unassigned command",()->MobileActivityAdd.ack(201,placed,command,TRIP,OWNER,REV));
  var wrongProduct=reply("added");savedIdea(wrongProduct).put("providerProductId","SOMEONE-ELSE");
  rejected("Different saved product acknowledged",()->MobileActivityAdd.ack(201,wrongProduct,command,TRIP,OWNER,REV));
  var wrongPlace=reply("added");savedIdea(wrongPlace).put("placeId","viator:another");
  rejected("Wrong stored provider identity acknowledged",()->MobileActivityAdd.ack(201,wrongPlace,command,TRIP,OWNER,REV));
  var missing=reply("added");missing.getJSONObject("trip").getJSONObject("brief").put("itineraryIdeas",new JSONArray());
  rejected("Idea not present in canonical trip acknowledged",()->MobileActivityAdd.ack(201,missing,command,TRIP,OWNER,REV));

  String exactBody=" \n"+command.body()+"\n ";
  var exact=MobileActivityAdd.parse(TARGET.dayId(),PRODUCT,TITLE,exactBody);
  check(exact.body().equals(exactBody)&&!receipt.proves(OWNER,TRIP,exact),"Journal and receipt distinguish exact request bytes");
  var key=new SecretKeySpec(new byte[32],"AES");
  byte[] blob=ActivityAddJournal.seal(exact,OWNER,TRIP,key);
  check(!new String(blob,StandardCharsets.ISO_8859_1).contains(TOKEN),"Selection token is never in cleartext on disk");
  check(!Arrays.equals(blob,ActivityAddJournal.seal(exact,OWNER,TRIP,key)),"Fresh encryption per write");
  check(exact.equals(ActivityAddJournal.open(blob,OWNER,TRIP,key)),"Journal reopens exact body, token and local evidence");
  rejected("Other owner opened pending selection",()->ActivityAddJournal.open(blob,"foreign",TRIP,key));
  rejected("Other trip opened pending selection",()->ActivityAddJournal.open(blob,OWNER,"foreign-trip",key));
  byte[] truncated=Arrays.copyOf(blob,blob.length-1);
  rejected("Truncated journal accepted",()->ActivityAddJournal.open(truncated,OWNER,TRIP,key));
  byte[] flipped=blob.clone();flipped[flipped.length-1]^=1;
  rejected("Tampered journal authenticated",()->ActivityAddJournal.open(flipped,OWNER,TRIP,key));
  System.out.println(checks+" provider-activity proof and journal checks passed.");
 }
}
