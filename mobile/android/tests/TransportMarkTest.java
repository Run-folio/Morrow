package com.morrovia.android;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.util.Arrays;
import javax.crypto.spec.SecretKeySpec;

final class TransportMarkTest {
 private static final String TRIP="saved-test-trip",OWNER="qa-owner";
 private static final String REV="2026-11-29T14:35:20.000Z",NEXT="2026-11-29T14:36:20.000Z",LATER="2026-11-29T14:37:20.000Z";
 private static final String LEG="return-leg-23",FROM="tokyo-first",TO="tokyo-repeat",DATE="2028-02-29";
 private static final String OP="38400000-8cf0-41bd-b23e-e3705fdd4e01";
 private static int checks;
 private interface Attempt{void run()throws Exception;}
 private static void check(boolean pass,String why){if(!pass)throw new AssertionError(why);checks++;}
 private static void reject(String why,Attempt work)throws Exception{
  try{work.run();throw new AssertionError(why);}
  catch(JSONException|IllegalArgumentException|IOException|GeneralSecurityException expected){checks++;}
 }
 private static JSONObject booking(JSONObject reply)throws JSONException{
  return reply.getJSONObject("trip").getJSONObject("brief").getJSONArray("bookings").getJSONObject(0);
 }
 private static JSONObject reply(String outcome)throws JSONException{
  var datedBooking=new JSONObject().put("id","transport-"+LEG).put("type","transport").put("date",JSONObject.NULL)
   .put("title","Tokyo to Tokyo").put("url",JSONObject.NULL).put("confirmation",JSONObject.NULL)
   .put("travellerMarkedBooked",true).put("mobileTransportMarkOperationId",OP).put("mobileTransportDepartureDate",DATE)
   .put("transportLegBinding",new JSONObject()
    .put("version",1).put("legId",LEG).put("mode","train").put("fromEndpointId",FROM).put("toEndpointId",TO)
    .put("fromLabel","Tokyo").put("toLabel","Tokyo"));
  var trip=new JSONObject().put("id",TRIP).put("ownerId",OWNER).put("schemaVersion",2).put("updatedAt",NEXT)
   .put("brief",new JSONObject().put("bookings",new JSONArray().put(datedBooking)));
  return new JSONObject().put("outcome",outcome).put("operationId",OP).put("trip",trip).put("bookingId","transport-"+LEG);
 }

 public static void main(String[] args)throws Exception{
  var scope=new MobileTransportMark.Scope(REV,LEG,"train",FROM,TO,DATE);
  var command=MobileTransportMark.request(OP,scope);
  var json=new JSONObject(command.body());
  check(json.length()==7&&json.get("operationId").equals(OP)&&json.get("expectedRevision").equals(REV)
   &&json.get("legId").equals(LEG)&&json.get("mode").equals("train")&&json.get("fromEndpointId").equals(FROM)
   &&json.get("toEndpointId").equals(TO)&&json.get("departureDate").equals(DATE),"Exact seven-field write scope");
  check(MobileTransportMark.request(scope).operationId().charAt(14)=='4',"Fresh UUIDv4");
  check(!command.toString().contains(LEG),"No itinerary identifiers leaked in logs");
  reject("Uppercase UUID accepted",()->MobileTransportMark.request(OP.toUpperCase(java.util.Locale.ROOT),scope));
  reject("Non-v4 UUID accepted",()->MobileTransportMark.request(OP.replace("-41bd-","-71bd-"),scope));
  reject("Unresolved departure silently accepted",()->new MobileTransportMark.Scope(REV,LEG,"train",FROM,TO,null));
  reject("Non-ISO date accepted",()->new MobileTransportMark.Scope(REV,LEG,"train",FROM,TO,"2028-2-29"));
  reject("Impossible departure accepted",()->new MobileTransportMark.Scope(REV,LEG,"train",FROM,TO,"2027-02-29"));
  reject("Route placeholder mode accepted",()->new MobileTransportMark.Scope(REV,LEG,"unknown",FROM,TO,DATE));
  reject("Repeated destination name conflated with same visit",()->new MobileTransportMark.Scope(REV,LEG,"train",FROM,FROM,DATE));
  reject("Unicode control in binding identity accepted",()->new MobileTransportMark.Scope(REV,LEG,"train",FROM,TO+"\u001e",DATE));
  reject("Body parser accepted unknown field",()->MobileTransportMark.parse(new JSONObject(command.body()).put("provider","expected-none").toString()));
  reject("Body parser coerced date",()->MobileTransportMark.parse(new JSONObject(command.body()).put("departureDate",20280301).toString()));
  reject("Body parser accepted residual content",()->MobileTransportMark.parse(command.body()+"\nx"));

  var response=reply("marked");
  var receipt=MobileTransportMark.ack(201,response,command,TRIP,OWNER,REV);
  check(receipt.proves(OWNER,TRIP,command)&&receipt.trip().get("updatedAt").equals(NEXT),"Exact canonical marked record and null booking date confirm");
  check(MobileTransportMark.ack(200,reply("already-saved"),command,TRIP,OWNER,NEXT).proves(OWNER,TRIP,command),"Replay equality permitted after reopen");
  check(!receipt.proves("owner-else",TRIP,command)&&!receipt.proves(OWNER,"other-trip",command),"Receipt identity bounds");
  response.getJSONObject("trip").put("ownerId","poison");
  receipt.trip().put("ownerId","poison");
  check(receipt.trip().get("ownerId").equals(OWNER),"Acknowledgement snapshot immutable");
  reject("201 did not advance the current revision",()->MobileTransportMark.ack(201,reply("marked"),command,TRIP,OWNER,NEXT));
  reject("Older replay reverted current snapshot",()->MobileTransportMark.ack(200,reply("already-saved"),command,TRIP,OWNER,LATER));
  reject("Owner crossed",()->MobileTransportMark.ack(201,reply("marked"),command,TRIP,"foreign",REV));
  reject("Trip crossed",()->MobileTransportMark.ack(201,reply("marked"),command,"foreign-trip",OWNER,REV));
  reject("GET snapshot recognised as authoritative mark",()->MobileTransportMark.ack(200,reply("already-saved").getJSONObject("trip"),command,TRIP,OWNER,REV));
  reject("Operation mismatch",()->MobileTransportMark.ack(201,reply("marked").put("operationId",OP.substring(0,35)+"2"),command,TRIP,OWNER,REV));
  reject("Booking ID mismatch",()->MobileTransportMark.ack(201,reply("marked").put("bookingId","transport-other"),command,TRIP,OWNER,REV));
  reject("Wrong response status/outcome accepted",()->MobileTransportMark.ack(200,reply("marked"),command,TRIP,OWNER,REV));
  var otherMark=reply("marked");booking(otherMark).put("travellerMarkedBooked",false);
  reject("An unmarked record approved the mark",()->MobileTransportMark.ack(201,otherMark,command,TRIP,OWNER,REV));
  var coerced=reply("marked");booking(coerced).put("travellerMarkedBooked","true");
  reject("Booking mark string coerced",()->MobileTransportMark.ack(201,coerced,command,TRIP,OWNER,REV));
  var duplicate=reply("marked");duplicate.getJSONObject("trip").getJSONObject("brief").getJSONArray("bookings").put(new JSONObject(booking(duplicate).toString()));
  reject("Ambiguous duplicate booking",()->MobileTransportMark.ack(201,duplicate,command,TRIP,OWNER,REV));
  var wrongMode=reply("marked");booking(wrongMode).getJSONObject("transportLegBinding").put("mode","ferry");
  reject("Binding crossed to another mode",()->MobileTransportMark.ack(201,wrongMode,command,TRIP,OWNER,REV));
  var wrongTo=reply("marked");booking(wrongTo).getJSONObject("transportLegBinding").put("toEndpointId","other-visit");
  reject("Binding crossed to another repeated endpoint",()->MobileTransportMark.ack(201,wrongTo,command,TRIP,OWNER,REV));
  var staleMark=reply("marked");booking(staleMark).put("mobileTransportMarkOperationId",OP.substring(0,35)+"2");
  reject("Missing exact canonical operation marker",()->MobileTransportMark.ack(201,staleMark,command,TRIP,OWNER,REV));
  var staleDate=reply("marked");booking(staleDate).put("mobileTransportDepartureDate","2028-03-01");
  reject("Departure marker not bound to saved itinerary day",()->MobileTransportMark.ack(201,staleDate,command,TRIP,OWNER,REV));
  var fakeDate=reply("marked");booking(fakeDate).put("date",DATE);
  reject("Fabricated booking date accepted as manual effect",()->MobileTransportMark.ack(201,fakeDate,command,TRIP,OWNER,REV));
  var decorated=reply("marked");booking(decorated).put("provider","not-a-provider-booking");
  reject("Synthetic provider decorated mark",()->MobileTransportMark.ack(201,decorated,command,TRIP,OWNER,REV));
  var pastedUrl=reply("marked");booking(pastedUrl).put("url","https://example.invalid");
  reject("External URL decorated mark",()->MobileTransportMark.ack(201,pastedUrl,command,TRIP,OWNER,REV));

  String exact=" \n"+command.body()+"\n ";
  var parsed=MobileTransportMark.parse(exact);
  check(parsed.body().equals(exact)&&!receipt.proves(OWNER,TRIP,parsed),"Exact request bytes are durable and receipt-bound");
  var key=new SecretKeySpec(new byte[32],"AES");byte[] blob=TransportMarkJournal.seal(parsed,OWNER,TRIP,key);
  check(!new String(blob,StandardCharsets.ISO_8859_1).contains(LEG),"Private route encrypted on disk");
  check(!Arrays.equals(blob,TransportMarkJournal.seal(parsed,OWNER,TRIP,key)),"Fresh random AES-GCM nonce");
  check(parsed.equals(TransportMarkJournal.open(blob,OWNER,TRIP,key)),"Retry keeps exact bytes, scoped identity and date");
  reject("Foreign owner decrypted journal",()->TransportMarkJournal.open(blob,"foreign",TRIP,key));
  reject("Foreign trip decrypted journal",()->TransportMarkJournal.open(blob,OWNER,"foreign-trip",key));
  byte[] damaged=blob.clone();damaged[damaged.length-1]^=1;
  reject("Altered journal decrypted",()->TransportMarkJournal.open(damaged,OWNER,TRIP,key));
  reject("Truncated journal decrypted",()->TransportMarkJournal.open(Arrays.copyOf(blob,16),OWNER,TRIP,key));
  System.out.println(checks+" native Transport mark and journal checks passed.");
 }
}
