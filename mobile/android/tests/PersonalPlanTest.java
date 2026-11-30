package com.morrovia.android;

import javax.crypto.KeyGenerator;
import org.json.*;

public final class PersonalPlanTest {
 interface Op{void run()throws Exception;}
 private static final String OWNER="owner-a", TRIP="trip-one", BASE="2026-11-28T11:00:00.000Z", NEW="2026-11-28T11:00:00.001Z";
 private static final String OP="a61d7c16-c3b0-4d95-990b-19452b74c8a1";
 private static final String UUID="555b5ef9-227d-4989-97a1-76825c6448e0";
 private static void check(boolean b){if(!b)throw new AssertionError();}
 private static void deny(Op op)throws Exception{
  try{op.run();throw new AssertionError("invalid command, acknowledgement or journal was accepted");}
  catch(IllegalArgumentException|JSONException|java.security.GeneralSecurityException|java.io.IOException expected){}
 }
 private static JSONObject trip(String rev,JSONArray plans)throws JSONException{
  return new JSONObject().put("id",TRIP).put("ownerId",OWNER).put("updatedAt",rev)
    .put("startDate","2027-03-03").put("endDate","2027-03-04")
    .put("stops",new JSONArray().put(new JSONObject().put("id","stop-1").put("name","Tokyo"))
                              .put(new JSONObject().put("id","stop-2").put("name","Tokyo")))
    .put("planItems",new JSONArray().put(day("day-1","stop-1","2027-03-03",1)).put(day("day-2","stop-2","2027-03-04",2)))
    .put("brief",new JSONObject().put("personalPlans",plans));
 }
 // Write the pre-edit format independently so a mutually changed reader/writer cannot hide a compatibility break.
 private static byte[] legacyAdd(String request,javax.crypto.SecretKey key)throws Exception{
  var clear=new java.io.ByteArrayOutputStream();
  try(var out=new java.io.DataOutputStream(clear)){out.writeBoolean(true);out.writeUTF(request);}
  var cipher=javax.crypto.Cipher.getInstance("AES/GCM/NoPadding");cipher.init(javax.crypto.Cipher.ENCRYPT_MODE,key);
  cipher.updateAAD(("morrovia.android.personalplans.v1\n"+OWNER+"\n"+TRIP).getBytes(java.nio.charset.StandardCharsets.UTF_8));
  var blob=new java.io.ByteArrayOutputStream();blob.write(1);blob.write(cipher.getIV());blob.write(cipher.doFinal(clear.toByteArray()));
  return blob.toByteArray();
 }
 private static JSONObject day(String id,String stop,String date,int n)throws JSONException{return new JSONObject().put("id",id).put("stopId",stop).put("date",date).put("dayNumber",n);}
 private static JSONObject answer(JSONObject plan, JSONObject trip,String outcome)throws JSONException{
  return new JSONObject().put("plan",plan).put("trip",trip).put("outcome",outcome);
 }
 public static void main(String[] ignored)throws Exception{
  var first=new PersonalPlan.Target("day-1","stop-1","2027-03-03");
  var input=new PersonalPlan.Fields(" Coffee ","16:00","  Downtown  ","  Bring a book\n ");
  var cmd=PersonalPlan.request(UUID,BASE,first,input);
  var exact=cmd.plan().json();
  check(cmd.plan().fields().equals(new PersonalPlan.Fields("Coffee","16:00","Downtown","Bring a book")));
  check(PersonalPlan.parse(cmd.body()).equals(cmd));
  deny(()->PersonalPlan.request(UUID,BASE,first,new PersonalPlan.Fields("  ","16:00","","")));
  deny(()->PersonalPlan.request(UUID,BASE,first,new PersonalPlan.Fields("A","24:00","","")));
  deny(()->PersonalPlan.request(UUID,BASE,first,new PersonalPlan.Fields("A","12:00","X".repeat(241),"")));
  deny(()->PersonalPlan.request(UUID,BASE,first,new PersonalPlan.Fields("A","12:00","Location","bad\u0000notes")));
  check(new PersonalPlan.Fields("\u00a0Coffee\uFEFF","16:00","  ","A\r\nB\rC").canonical().equals(new PersonalPlan.Fields("Coffee","16:00","","A\nB\nC")));
  deny(()->new PersonalPlan.Fields("A","16:00","","Bad\u0090").canonical());
  deny(()->new PersonalPlan.Fields("Bad\ud800","16:00","","").canonical());
  deny(()->new PersonalPlan.Target("day","stop","2027-02-29"));
  String path="/api/mobile/v1/trips/trip-one/personal-plans";check(ApiContract.personalPlans(TRIP).equals(path)&&ApiContract.usesExpectedOwner("POST",path));
  deny(()->ApiContract.personalPlans("../elsewhere"));
  check(!ApiContract.usesExpectedOwner("GET",path));
  var stage=java.net.URI.create("https://staging.morrovia.com");
  var session=MorroviaApi.Session.fromServerCookie(stage,"__Secure-better-auth.session_token=ephemeral.qa; Secure; HttpOnly; Path=/",OWNER);
  deny(()->new MorroviaApi(java.net.URI.create("https://morrovia.com")).createPersonalPlan(session,TRIP,cmd.body()));
  var current=trip(NEW,new JSONArray().put(exact));
  check(PersonalPlan.ack(201,answer(exact,current,"created"),cmd,TRIP,OWNER,BASE)==current);
  check(PersonalPlan.ack(200,answer(exact,current,"already-saved"),cmd,TRIP,OWNER,NEW)==current);
  deny(()->PersonalPlan.ack(201,answer(exact,current,"already-saved"),cmd,TRIP,OWNER,BASE));
  deny(()->PersonalPlan.ack(409,answer(exact,current,"created"),cmd,TRIP,OWNER,BASE));
  deny(()->PersonalPlan.ack(201,answer(exact,trip(BASE,new JSONArray().put(exact)),"created"),cmd,TRIP,OWNER,BASE));
  deny(()->PersonalPlan.ack(201,answer(exact,current,"created"),cmd,TRIP,"other-owner",BASE));
  deny(()->PersonalPlan.ack(201,answer(exact,trip(NEW,new JSONArray().put(exact).put(exact)),"created"),cmd,TRIP,OWNER,BASE));
  deny(()->PersonalPlan.ack(201,answer(new JSONObject(exact.toString()).put("notes","changed"),current,"created"),cmd,TRIP,OWNER,BASE));
  deny(()->PersonalPlan.ack(201,answer(exact,trip(NEW,new JSONArray()),"created"),cmd,TRIP,OWNER,BASE));
  check(ItineraryReadModel.from(current).days().get(0).personal().get(0).equals(cmd.plan()));
  check(ItineraryReadModel.from(current).days().get(1).personal().isEmpty());
  var orphan=trip(NEW,new JSONArray().put(exact));orphan.put("planItems",new JSONArray().put(day("day-1","stop-2","2027-03-03",1)));
  var read=ItineraryReadModel.from(orphan);check(read.days().get(0).personal().isEmpty()&&read.unplaced().equals(java.util.List.of(cmd.plan())));
  var dupeDay=trip(NEW,new JSONArray().put(exact));
  dupeDay.getJSONArray("planItems").put(day("day-1","stop-1","2027-03-03",1));
  check(ItineraryReadModel.from(dupeDay).unplaced().equals(java.util.List.of(cmd.plan())));
  var malformed=trip(NEW,new JSONArray().put(exact).put(exact));deny(()->ItineraryReadModel.from(malformed));
  var keygen=KeyGenerator.getInstance("AES");keygen.init(256);var key=keygen.generateKey();
  var draft=PersonalPlanJournal.Record.draft(first,BASE,input);
  var sealed=PersonalPlanJournal.seal(draft,OWNER,TRIP,key);
  check(draft.equals(PersonalPlanJournal.open(sealed,OWNER,TRIP,key)));
  deny(()->PersonalPlanJournal.open(sealed,"owner-b",TRIP,key));
  deny(()->PersonalPlanJournal.open(sealed,OWNER,"trip-two",key));
  check(!new String(sealed,java.nio.charset.StandardCharsets.ISO_8859_1).contains("Bring a book"));
  var requested=PersonalPlanJournal.Record.request(cmd);var encoded=PersonalPlanJournal.seal(requested,OWNER,TRIP,key);
  check(PersonalPlanJournal.open(encoded,OWNER,TRIP,key).body().equals(cmd.body()));
  encoded[encoded.length-1]^=1;deny(()->PersonalPlanJournal.open(encoded,OWNER,TRIP,key));
  // Existing encrypted adds still round-trip as version 1 and can recover on reopen.
  var oldAdd=legacyAdd(cmd.body(),key);
  check(oldAdd[0]==1&&PersonalPlanJournal.open(oldAdd,OWNER,TRIP,key).recoverableAdd().equals(cmd));
  var editedFields=new PersonalPlan.Fields("Evening coffee","18:15","Kyoto","Updated note");
  var edit=PersonalPlan.editRequest(OP,cmd.plan(),BASE,editedFields);
  check(edit.operationId().equals(OP)&&edit.plan().id().equals(UUID)&&edit.plan().target().equals(first));
  var editBody=new JSONObject(edit.body());
  check(!editBody.has("id")&&editBody.getString("operationId").equals(OP)&&editBody.length()==9);
  check(PersonalPlan.parseEdit(UUID,edit.body()).equals(edit));
  deny(()->PersonalPlan.editRequest(OP,cmd.plan(),BASE,cmd.plan().fields()));
  deny(()->PersonalPlan.parseEdit(UUID,new JSONObject(edit.body()).put("id",UUID).toString()));
  var editPath=ApiContract.personalPlan(TRIP,UUID);
  check(editPath.equals(path+"/"+UUID)&&ApiContract.usesExpectedOwner("PATCH",editPath)&&!ApiContract.usesExpectedOwner("POST",editPath));
  deny(()->ApiContract.personalPlan(TRIP,"../../edit"));
  deny(()->new MorroviaApi(java.net.URI.create("https://morrovia.com")).editPersonalPlan(session,TRIP,UUID,edit.body()));

  var changed=edit.plan().json();
  var editTrip=trip(NEW,new JSONArray().put(changed));
  check(PersonalPlan.editAck(200,answer(changed,editTrip,"updated").put("operationId",OP),edit,TRIP,OWNER,BASE)==editTrip);
  check(PersonalPlan.editAck(200,answer(changed,editTrip,"already-saved").put("operationId",OP),edit,TRIP,OWNER,NEW)==editTrip);
  deny(()->PersonalPlan.editAck(200,answer(changed,editTrip,"already-saved"),edit,TRIP,OWNER,NEW));
  deny(()->PersonalPlan.editAck(200,answer(changed,editTrip,"already-saved").put("operationId",UUID),edit,TRIP,OWNER,NEW));
  deny(()->PersonalPlan.editAck(409,answer(changed,editTrip,"already-saved").put("operationId",OP),edit,TRIP,OWNER,NEW));
  deny(()->PersonalPlan.editAck(200,answer(changed,editTrip,"updated").put("operationId",OP),edit,TRIP,"wrong-owner",BASE));
  deny(()->PersonalPlan.editAck(200,answer(changed,trip(BASE,new JSONArray().put(changed)),"updated").put("operationId",OP),edit,TRIP,OWNER,BASE));
  deny(()->PersonalPlan.editAck(200,answer(changed,trip(NEW,new JSONArray().put(exact)),"already-saved").put("operationId",OP),edit,TRIP,OWNER,NEW));
  deny(()->PersonalPlan.editAck(200,answer(changed,editTrip,"already-saved").put("operationId",OP),edit,TRIP,OWNER,"2026-11-28T11:00:00.002Z"));
  check(ItineraryReadModel.from(editTrip).days().get(0).personal().equals(java.util.List.of(edit.plan())));
  var moved=new JSONObject(changed.toString()).put("dayId","day-2").put("stopId","stop-2").put("date","2027-03-04");
  deny(()->PersonalPlan.editAck(200,answer(moved,trip(NEW,new JSONArray().put(moved)),"updated").put("operationId",OP),edit,TRIP,OWNER,BASE));

  var editDraft=PersonalPlanJournal.Record.editDraft(cmd.plan().id(),first,BASE,editedFields);
  var heldDraft=PersonalPlanJournal.seal(editDraft,OWNER,TRIP,key);
  check(heldDraft[0]==2&&editDraft.equals(PersonalPlanJournal.open(heldDraft,OWNER,TRIP,key)));
  var heldSave=PersonalPlanJournal.seal(PersonalPlanJournal.Record.edit(edit),OWNER,TRIP,key);
  var recoveredEdit=PersonalPlanJournal.open(heldSave,OWNER,TRIP,key);
  check(recoveredEdit.recoverableAdd()==null&&recoveredEdit.isEdit()&&recoveredEdit.editPlanId().equals(UUID)&&recoveredEdit.body().equals(edit.body()));
  deny(()->PersonalPlanJournal.open(heldSave,"owner-b",TRIP,key));
  heldSave[0]=1;deny(()->PersonalPlanJournal.open(heldSave,OWNER,TRIP,key));

  System.out.println("PASS personal-plan create/edit acknowledgement, exact operation receipt, placement/orphan and v1/v2 encrypted recovery checks.");
 }
}
