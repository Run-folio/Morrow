package com.morrovia.android;

import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.Objects;
import java.util.regex.Pattern;
import org.json.JSONException;
import org.json.JSONObject;
import org.json.JSONTokener;

/** Exact native command and authoritative proof for adding a listing to a day, never booking it. */
final class MobileActivityAdd {
 static final int TOKEN_LIMIT=6000;
 private static final int BODY_LIMIT=8192, TITLE_LIMIT=180;
 private static final Pattern PRODUCT=Pattern.compile("[A-Za-z0-9_-]{1,80}");
 private static final Pattern PATH_DAY=Pattern.compile("[A-Za-z0-9][A-Za-z0-9_.:-]{0,239}");
 private static final Pattern TOKEN=Pattern.compile("[A-Za-z0-9_-]+[.][A-Za-z0-9_-]{43}");
 private static final String MARKER="mobilePlacementOperationId";

 static final class Command {
  private final String operationId,revision,productId,title,body;
  private final PersonalPlan.Target target;
  private Command(String operationId,String revision,PersonalPlan.Target target,String productId,String title,String body){
   this.operationId=operationId;this.revision=revision;this.target=target;this.productId=productId;this.title=title;this.body=body;
  }
  String operationId(){return operationId;}
  String revision(){return revision;}
  PersonalPlan.Target target(){return target;}
  String productId(){return productId;}
  String title(){return title;}
  String body(){return body;}
  /** Fresh selection is tied to this exact revision; no silently rebased body on retry. */
  boolean matches(String revision,PersonalPlan.Target target){return this.revision.equals(revision)&&this.target.equals(target);}
  @Override public boolean equals(Object other){
   return other instanceof Command c&&target.equals(c.target)&&productId.equals(c.productId)&&title.equals(c.title)&&body.equals(c.body);
  }
  @Override public int hashCode(){return Objects.hash(target,productId,title,body);}
  @Override public String toString(){return "Provider activity add command (private)";}
 }

 static Command request(String operationId,String revision,PersonalPlan.Target target,String productId,String title,String selectionToken)throws JSONException{
  requireOperation(operationId);PersonalPlan.revision(revision);Objects.requireNonNull(target);
  requireListing(productId,title);requireToken(selectionToken);
  var body=new JSONObject().put("operationId",operationId).put("expectedRevision",revision).put("stopId",target.stopId())
    .put("date",target.date()).put("selectionToken",selectionToken).toString();
  return parse(target.dayId(),productId,title,body);
 }
 static Command parse(String dayId,String productId,String title,String exactBody)throws JSONException{
  requireListing(productId,title);
  if(dayId==null||!PATH_DAY.matcher(dayId).matches())throw new IllegalArgumentException("Invalid saved day ID");
  if(exactBody==null||exactBody.length()>BODY_LIMIT||exactBody.getBytes(StandardCharsets.UTF_8).length>BODY_LIMIT)
   throw new IllegalArgumentException("Activity add is too large");
  var tokenizer=new JSONTokener(exactBody);
  if(!(tokenizer.nextValue() instanceof JSONObject json)||tokenizer.nextClean()!=0||json.length()!=5)
   throw new JSONException("Unexpected activity add format");
  String operationId=PersonalPlan.string(json,"operationId"),revision=PersonalPlan.string(json,"expectedRevision");
  requireOperation(operationId);PersonalPlan.revision(revision);requireToken(PersonalPlan.string(json,"selectionToken"));
  var target=new PersonalPlan.Target(dayId,PersonalPlan.string(json,"stopId"),PersonalPlan.string(json,"date"));
  return new Command(operationId,revision,target,productId,title,exactBody);
 }
 private static void requireOperation(String id){if(!ApiContract.isPlanId(id))throw new IllegalArgumentException("Invalid activity add operation");}
 private static void requireListing(String product,String title){
  if(product==null||!PRODUCT.matcher(product).matches()||title==null||title.isBlank()||
     !PersonalPlan.allowed(title,TITLE_LIMIT,false)||!PersonalPlan.trim(title).equals(title))
   throw new IllegalArgumentException("Invalid selected listing");
 }
 private static void requireToken(String token){
  if(token==null||token.length()>TOKEN_LIMIT||!TOKEN.matcher(token).matches())throw new IllegalArgumentException("Invalid selected listing proof");
 }
 static void requireScope(String owner,String trip){
  if(!PersonalPlan.identifier(owner))throw new IllegalArgumentException("Invalid verified owner");
  ApiContract.trip(trip);
 }

 static final class Receipt{
  private final String owner,tripId,tripSnapshot;
  private final Command command;
  private Receipt(String owner,String tripId,Command command,JSONObject trip){
   this.owner=owner;this.tripId=tripId;this.command=command;this.tripSnapshot=trip.toString();
  }
  /** Receipt creation is private and only reachable after authoritative acknowledgement. */
  boolean proves(String owner,String tripId,Command expected){
   return this.owner.equals(owner)&&this.tripId.equals(tripId)&&command.equals(expected);
  }
  JSONObject trip()throws JSONException{return new JSONObject(tripSnapshot);}
  @Override public String toString(){return "Provider activity placement receipt (private)";}
 }

 static Receipt ack(int status,JSONObject reply,Command command,String tripId,String ownerId,String currentRevision)throws JSONException{
  requireScope(ownerId,tripId);
  String outcome=status==201?"added":status==200?"already-saved":"";
  if(outcome.isEmpty()||reply==null||!outcome.equals(reply.opt("outcome"))||
     !command.operationId().equals(reply.opt("operationId")))throw new JSONException("Activity add was not confirmed");
  var trip=reply.getJSONObject("trip");
  var revision=PersonalPlan.revision(PersonalPlan.string(trip,"updatedAt"));
  if(!tripId.equals(trip.opt("id"))||!ownerId.equals(trip.opt("ownerId"))||
     !(trip.opt("schemaVersion") instanceof Number sv)||sv.doubleValue()!=2||
     !revision.isAfter(PersonalPlan.revision(command.revision()))||
     revision.isBefore(PersonalPlan.revision(currentRevision))||!targetIn(trip,command.target()))
   throw new JSONException("Unconfirmed revision or target day");
  var top=placed(reply.getJSONObject("idea"),command);
  var rows=trip.getJSONObject("brief").getJSONArray("itineraryIdeas");
  int matching=0;
  for(int i=0;i<rows.length();i++){
   var row=rows.optJSONObject(i);if(row==null)continue;
   boolean sameId=top.id().equals(row.opt("id")),sameOperation=command.operationId().equals(row.opt(MARKER));
   if(sameId||sameOperation){
    if(!sameId||!sameOperation||!top.equals(placed(row,command)))throw new JSONException("Canonical activity does not match the add receipt");
    matching++;
   }
  }
  if(matching!=1)throw new JSONException("No unique saved activity for this add");
  return new Receipt(ownerId,tripId,command,trip);
 }

 private record Placed(String id,String title){}
 private static Placed placed(JSONObject idea,Command command)throws JSONException{
  String ideaId=PersonalPlan.string(idea,"id"),title=PersonalPlan.string(idea,"title");
  if(ideaId.isBlank()||!PersonalPlan.allowed(ideaId,400,false)||!PersonalPlan.trim(ideaId).equals(ideaId)||
     !"viator".equals(idea.opt("provider"))||!"live-provider-inventory".equals(idea.opt("source"))||!"activity".equals(idea.opt("category"))||
     !command.productId().equals(idea.opt("providerProductId"))||!("viator:"+command.productId()).equals(idea.opt("placeId"))||
     !command.operationId().equals(idea.opt(MARKER))||
     !command.target().dayId().equals(idea.opt("dayId"))||!command.target().stopId().equals(idea.opt("stopId"))||
     !idea.has("dayPart")||!idea.isNull("dayPart")||!idea.isNull("startsAt"))
   throw new JSONException("Wrong provider activity or placement");
  requireListing(command.productId(),title);
  return new Placed(ideaId,title);
 }

 /** Only a unique, currently dated occurrence in the saved calendar is valid. */
 static boolean targetIn(JSONObject trip,PersonalPlan.Target target){
  try{
   var start=LocalDate.parse(PersonalPlan.string(trip,"startDate"));
   var end=LocalDate.parse(PersonalPlan.string(trip,"endDate"));
   var when=LocalDate.parse(target.date());
   if(when.isBefore(start)||when.isAfter(end))return false;
   int number=Math.toIntExact(java.time.temporal.ChronoUnit.DAYS.between(start,when)+1);
   var days=trip.getJSONArray("planItems");
   var stops=trip.getJSONArray("stops");
   int dayCount=0,stopCount=0;
   for(int i=0;i<days.length();i++){
    var day=days.optJSONObject(i);
    if(day==null||!target.dayId().equals(day.opt("id")))continue;
    if(!target.same(day)||!(day.opt("dayNumber") instanceof Number stored)||stored.doubleValue()!=number)return false;
    dayCount++;
   }
   for(int i=0;i<stops.length();i++){
    var stop=stops.optJSONObject(i);
    if(stop!=null&&target.stopId().equals(stop.opt("id")))stopCount++;
   }
   return dayCount==1&&stopCount==1;
  }catch(Exception invalid){return false;}
 }
}
