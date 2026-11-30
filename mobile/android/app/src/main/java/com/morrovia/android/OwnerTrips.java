package com.morrovia.android;

import android.app.AlertDialog;
import android.content.Context;
import android.text.Editable;
import android.text.InputFilter;
import android.text.TextWatcher;
import android.util.AtomicFile;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;

/** Only the verified foreground account can view or dispatch writes for cloud trips. */
final class OwnerTrips {
 private static final String SAVED="Saved to My Trips.";
 private final PlannerActivity a;
 private final MorroviaApi api;
 private final ExecutorService io;
 private final TransportPanel transportPanel;
 private final TransportMarkJournal transportMarkJournal;
 private final OverviewPanel overviewPanel;
 private final RouteMapPanel mapPanel;
 private final StaysPanel staysPanel;
 private final StayChoicesPanel stayChoicesPanel;
 private final StayPlanJournal stayJournal;
 private final ItineraryPanel itineraryPanel;
 private final ActivityInventoryPanel activityPanel;
 private final ActivityAddJournal activityJournal;
 private MobileActivityAdd.Command activityPending;
 private boolean activityJournalUnreadable;
 private PersonalPlan.Target activityTarget;
 private String activityStatus="";
 private ItineraryReadModel itinerary;
 private final PersonalPlanJournal planJournal;
 private final PersonalPlanForm planForm;
 private final Map<String,PersonalPlanJournal.Record> unsyncedForms=new HashMap<>();
 private PersonalPlanJournal.Record planPending,formBase;
 private boolean journalUnreadable;
 private String planStatus="";
 private int itineraryDay;
 private WorkspaceNav.DayBookmark lastDay;
 private boolean moreOpen;
 private boolean itineraryOpen,returnItinerary;
 private OverviewReadModel overview;
 private boolean titleEditing;
 private boolean transportOpen,returnTransport,transportFromMap;
 private TransportReadModel transport;
 private String transportStatus="",transportFocusLeg;
 private MobileTransportMark.Command transportMarkPending;
 private boolean transportMarkUnreadable;
 private String transportMarkStatus="";
 private boolean mapOpen,returnMap;
 private RouteMapReadModel routeMap;
 private String mapStatus="";
 private boolean staysOpen,returnStays;
 private StaysReadModel stays;
 private String staysStatus="";
 private String staySelectionStatus="", preferredStayStop;
 private StaysReadModel.Stop choosingStay;
 private MobileStayPlan.Command stayPending;
 private boolean stayJournalUnreadable;
 private volatile long generation;
 private String mode="", shownOwner="", returnOwner="", returnId="", status="";
 private String id;
 private JSONObject cloud;
 private JSONArray trips;
 private EditText input;
 private AlertDialog dialog;
 private boolean busy,pendingUnreadable;
 private Pending pending;
 private final Map<String,Pending> failedCheckpoints=new HashMap<>();
 private record Pending(String revision,String title){}
 /** Pure policy shared by the Android callbacks and JVM behavioral checks. */
 static final class Guard {
  static boolean canUse(long issued,long now,MorroviaApi.Session expected,MorroviaApi.Session current){
   return issued==now&&expected!=null&&expected==current;
  }
  static boolean canPromote(String boundOwner,String activeOwner){
   return boundOwner==null||boundOwner.equals(activeOwner);
  }
  static boolean matches(String id,String rev,String owner,String expectedId,String expectedOwner){
   try{ApiContract.trip(id);Instant.parse(rev);}
   catch(RuntimeException e){return false;}
   return expectedOwner.equals(owner)&&(expectedId==null||expectedId.equals(id));
  }
  static boolean confirmed(String base,String incoming,String sentTitle,String receivedTitle){
   try{return sentTitle.equals(receivedTitle)&&Instant.parse(incoming).isAfter(Instant.parse(base));}
   catch(RuntimeException e){return false;}
  }
 }
 private interface Call { MorroviaApi.Reply run() throws IOException; }
 private interface Finish { void run(MorroviaApi.Reply reply) throws JSONException,IOException; }

 OwnerTrips(PlannerActivity a,MorroviaApi stage,ExecutorService io){this.a=a;api=stage;this.io=io;transportPanel=new TransportPanel(a);transportMarkJournal=new TransportMarkJournal(a);overviewPanel=new OverviewPanel(a);mapPanel=new RouteMapPanel(a,overviewPanel);staysPanel=new StaysPanel(a,overviewPanel);stayChoicesPanel=new StayChoicesPanel(a,overviewPanel);stayJournal=new StayPlanJournal(a);itineraryPanel=new ItineraryPanel(a,overviewPanel);activityPanel=new ActivityInventoryPanel(a,overviewPanel);activityJournal=new ActivityAddJournal(a);planForm=new PersonalPlanForm(a);planJournal=new PersonalPlanJournal(a);}

 void clearVisible(){
  finishPlanForm();
  ++generation;
  if(dialog!=null){dialog.dismiss();dialog=null;}
  if(mode.isEmpty())return;
  if(!shownOwner.isEmpty()){
   returnOwner=shownOwner;returnId=(mode.equals("trip")||mode.equals("opening"))&&id!=null?id:"";
   if(mode.equals("trip")){returnTransport=transportOpen&&!transportFromMap;returnMap=mapOpen;returnStays=staysOpen;returnItinerary=itineraryOpen;}
  }
  checkpointPending();
  if(input!=null)((InputMethodManager)a.getSystemService(Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(input.getWindowToken(),0);
  cloud=null;overview=null;titleEditing=false;moreOpen=false;trips=null;pending=null;input=null;busy=false;shownOwner="";mode="private";
  clearTransport();clearItinerary();clearMap();clearStays();
  a.initialise("owner-private");
 }

 boolean redraw(){
  if(!mode.equals("private"))return !mode.isEmpty();
  var s=a.activeSession();
  if(s!=null&&s.ownerId().equals(returnOwner)){
   String returnTrip=returnId;returnOwner="";returnId="";
   if(!returnTrip.isEmpty())open(s,returnTrip,returnTransport,returnItinerary,returnMap,returnStays);else list();
   return true;
  }
  mode="";returnOwner="";returnId="";returnTransport=false;returnItinerary=false;returnMap=false;returnStays=false;lastDay=null;
  a.search();return true;
 }

 boolean back(){
  if(mode.isEmpty())return false;
  if(moreOpen){closeMore();return true;}
  if(planForm.isOpen()){finishPlanForm();draw();return true;}
  if(activityTarget!=null){closeActivityPicker();return true;}
  if(itineraryOpen&&itineraryPanel.closeCalendar())return true;
  if(itineraryOpen){backFromItinerary();return true;}
  if(transportOpen){backFromTransport();return true;}
  if(mapOpen){backFromMap();return true;}
  if(choosingStay!=null){closeStayChoices();return true;}
  if(staysOpen){backFromStays();return true;}
  if(titleEditing){
   if(!checkpointPending()){notice("Couldn’t keep your trip title edit. Keep this trip open and try again.");return true;}
   if(input!=null)((InputMethodManager)a.getSystemService(Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(input.getWindowToken(),0);
   titleEditing=false;input=null;showCurrentOverview();return true;
  }
  if(mode.equals("trip")&&a.activeSession()!=null){checkpointPending();list();return true;}
  leave();return true;
 }

 private void leave(){
  checkpointPending();++generation;
  mode="";shownOwner="";returnOwner="";returnId="";id=null;cloud=null;overview=null;titleEditing=false;moreOpen=false;lastDay=null;trips=null;input=null;
  busy=false;pending=null;status="";returnTransport=false;returnItinerary=false;returnMap=false;returnStays=false;clearTransport();clearItinerary();clearMap();clearStays();
  a.search();
 }

 void saveGuest(JSONObject trip){
  var session=a.activeSession();
  if(session==null||!mode.isEmpty()||trip==null||!trip.has("ownerId")||!trip.isNull("ownerId"))return;
  final String tripId=trip.optString("id"), json=trip.toString();
  try {
   ApiContract.trip(tripId);
   // Record only the account selected by the explicit Save action. If the connection drops,
   // permit an idempotent retry only to that same owner, never to a newly signed-in account.
   AtomicFile binding=file("promotion",tripId);
   String owner=read(binding);
   if(!Guard.canPromote(owner,session.ownerId())){
    notice("A save was started for this draft in a different account. The local draft is still here.");return;
   }
   if(owner==null)write(binding,session.ownerId());
  }catch(IOException|IllegalArgumentException e){notice("Couldn’t protect this draft on the device. Nothing was sent.");return;}
  mode="promote";shownOwner=session.ownerId();status="Saving…";busy=true;
  draw();
  request(session,()->api.promoteTrip(session,tripId,json),reply->{
   if(reply!=null&&reply.successful()){
    var doc=owned(new JSONObject(reply.body()).getJSONObject("trip"),session.ownerId(),tripId);
    showTrip(session,doc,SAVED);loadOverview();return;
   }
   status=failure(reply,"The save wasn’t confirmed. Your draft is still here. Return to it to try again.");
   draw();
  });
 }

 void list(){list(false);}
 private void list(boolean titleCheckpointed){
  var s=a.activeSession();
  if(s==null)return;
  if(!titleCheckpointed&&!checkpointPending()){notice("Couldn’t keep your trip title edit. Keep this trip open and try again.");return;}
  ++generation;clearTransport();clearItinerary();clearMap();clearStays();returnTransport=false;returnItinerary=false;returnMap=false;returnStays=false;mode="list";shownOwner=s.ownerId();id=null;trips=null;pending=null;cloud=null;overview=null;titleEditing=false;moreOpen=false;lastDay=null;input=null;
  status="Loading…";busy=true;draw();
  request(s,()->api.listTrips(s),reply->{
   if(reply!=null&&reply.successful()){
    trips=new JSONObject(reply.body()).getJSONArray("trips");
    for(int i=0;i<trips.length();i++)owned(trips.getJSONObject(i),s.ownerId(),null);
    status=trips.length()==0?"No saved trips yet.":"";
   }else status=failure(reply,"Couldn’t load trips.");
   draw();
  });
 }

 private void open(MorroviaApi.Session s,String tripId){open(s,tripId,false);}
 private void open(MorroviaApi.Session s,String tripId,boolean viewTransport){open(s,tripId,viewTransport,false,false);}
 private void open(MorroviaApi.Session s,String tripId,boolean viewTransport,boolean viewItinerary,boolean viewMap){open(s,tripId,viewTransport,viewItinerary,viewMap,false);}
 private void open(MorroviaApi.Session s,String tripId,boolean viewTransport,boolean viewItinerary,boolean viewMap,boolean viewStays){
  if(a.activeSession()!=s)return;
  ++generation;clearTransport();clearItinerary();clearMap();clearStays();returnTransport=viewTransport;returnItinerary=viewItinerary;returnMap=viewMap;returnStays=viewStays;mode="opening";shownOwner=s.ownerId();id=tripId;trips=null;cloud=null;overview=null;titleEditing=false;moreOpen=false;pending=null;input=null;
  status="Opening trip…";busy=true;draw();
  request(s,()->api.openOverview(s,tripId),reply->{
   if(reply!=null&&reply.successful()){
    JSONObject answer=new JSONObject(reply.body());
    JSONObject doc=owned(answer.getJSONObject("trip"),s.ownerId(),tripId),snapshot=answer.getJSONObject("overview");
    if(!TransportDisplay.forCurrent(snapshot.optString("tripId"),snapshot.optString("revision"),tripId,doc.optString("updatedAt")))
     throw new JSONException("Unmatched Overview revision");
    showTrip(s,doc,"",OverviewReadModel.from(snapshot));
    boolean restoreTransport=returnTransport,restoreItinerary=returnItinerary,restoreMap=returnMap,restoreStays=returnStays;returnTransport=false;returnItinerary=false;returnMap=false;returnStays=false;
    if(restoreMap)readMap();else if(restoreTransport)readTransport();else if(restoreStays)readStays();else if(restoreItinerary)readItinerary();
    return;
   }
   status=failure(reply,"Couldn’t open trip.");draw();
  });
 }

 private static JSONObject owned(JSONObject doc,String owner,String expectedId)throws JSONException {
  String id=doc.getString("id");
  if(!Guard.matches(id,doc.getString("updatedAt"),doc.getString("ownerId"),expectedId,owner))
   throw new JSONException("Unexpected trip");
  return doc;
 }

 private void showTrip(MorroviaApi.Session s,JSONObject doc,String message)throws JSONException{showTrip(s,doc,message,null);}
 private void showTrip(MorroviaApi.Session s,JSONObject doc,String message,OverviewReadModel snapshot)throws JSONException{
  overview=snapshot;titleEditing=false;mode="trip";shownOwner=s.ownerId();id=doc.getString("id");cloud=doc;trips=null;status=message;input=null;pending=null;pendingUnreadable=false;
  try{
   String text=read(editFile());
   pending=failedCheckpoints.get(editKey());
   if(text!=null&&pending==null){
    var stored=new JSONObject(text);
    String title=stored.getString("title"),rev=stored.getString("updatedAt");
    Instant.parse(rev);
    if(title.length()>160)throw new IOException();
    pending=new Pending(rev,title);
   }
  }catch(IOException|JSONException|RuntimeException e){pendingUnreadable=true;status="The local edit couldn’t be read. It was kept unchanged.";}
  draw();
 }

 /** One pinned dock across usable saved-trip surfaces; never rendered for a guest or hidden owner. */
 private WorkspaceNav.Tab workspaceTab(){
  if(!"trip".equals(mode)||cloud==null||titleEditing||staysOpen||activityTarget!=null||planForm.isOpen())return null;
  if(itineraryOpen)return WorkspaceNav.Tab.ITINERARY;
  if(transportOpen)return WorkspaceNav.Tab.TRANSPORT;
  if(mapOpen)return WorkspaceNav.Tab.MAP;
  return WorkspaceNav.Tab.OVERVIEW;
 }
 private void attachDock(){
  var active=workspaceTab();var session=a.activeSession();
  if(active==null||session==null||!session.ownerId().equals(shownOwner))return;
  final long drawn=generation;
  a.tripDock(WorkspaceNav.selected(active,moreOpen),busy?null:target->{
   if(Guard.canUse(drawn,generation,session,a.activeSession())&&workspaceTab()==active)navigate(target);
  },this::closeMore,
    ()->openMoreAction(()->readStays(true)),
    ()->openMoreAction(()->{titleEditing=true;draw();}),
    ()->openMoreAction(()->list(true)));
 }
 private void navigate(WorkspaceNav.Tab target){
  switch(WorkspaceNav.choose(workspaceTab(),moreOpen,busy,target)){
   case KEEP -> {}
   case OPEN_MORE -> {moreOpen=true;attachDock();}
   case CLOSE_MORE -> closeMore();
   case SWITCH -> goToTab(target);
  }
 }
 private void closeMore(){
  if(!moreOpen)return;
  moreOpen=false;attachDock();
 }
 private boolean clearWorkspaceScreens(){
  if(!checkpointPending()){notice("Couldn’t keep your trip title edit. Keep this trip open and try again.");return false;}
  ++generation;moreOpen=false;busy=false;clearTransport();clearItinerary();clearMap(true);clearStays();
  return true;
 }
 private void goToTab(WorkspaceNav.Tab target){
  if(!clearWorkspaceScreens())return;
  switch(target){
   case ITINERARY -> readItinerary(true);
   case MAP -> readMap(true);
   case TRANSPORT -> readTransport(true);
   case OVERVIEW -> showCurrentOverview();
   case MORE -> throw new IllegalArgumentException("More is an overlay");
  }
 }
 private void openMoreAction(Runnable action){
  var s=a.activeSession();
  if(!moreOpen||busy||workspaceTab()==null||s==null||!shownOwner.equals(s.ownerId())||!clearWorkspaceScreens())return;
  action.run();
 }
 private void showCurrentOverview(){if(overview==null)loadOverview();else draw();}
 private void loadOverview(){
  var s=a.activeSession();
  if(s==null||!s.ownerId().equals(shownOwner)||busy||workspaceTab()!=WorkspaceNav.Tab.OVERVIEW){draw();return;}
  final String requested=id,revision=cloud.optString("updatedAt");
  ++generation;busy=true;draw();
  request(s,()->api.openOverview(s,requested),reply->{
   if(reply!=null&&reply.successful())try{
    var data=new JSONObject(reply.body());var trip=owned(data.getJSONObject("trip"),s.ownerId(),requested);
    var snapshot=data.getJSONObject("overview");
    if(revision.equals(trip.optString("updatedAt"))&&TransportDisplay.forCurrent(snapshot.optString("tripId"),snapshot.optString("revision"),requested,revision))
     overview=OverviewReadModel.from(snapshot);
   }catch(JSONException|RuntimeException invalid){}
   draw();
  });
 }

 private void clearItinerary(){
  planForm.dismiss();itineraryPanel.clear();activityPanel.clear();activityTarget=null;formBase=null;itineraryOpen=false;itinerary=null;
  activityPending=null;activityJournalUnreadable=false;activityStatus="";
  planPending=null;journalUnreadable=false;planStatus="";itineraryDay=0;
 }
 private void backFromItinerary(){finishPlanForm();goToTab(WorkspaceNav.back(WorkspaceNav.Tab.ITINERARY,false));}
 private void readItinerary(){readItinerary(false);}
 private void readItinerary(boolean titleCheckpointed){
  var s=a.activeSession();
  if(s==null||busy||cloud==null||!mode.equals("trip")||!shownOwner.equals(s.ownerId()))return;
  if(!titleCheckpointed&&!checkpointPending()){notice("Couldn’t keep your trip title edit. Keep this trip open and try again.");return;}
  if(input!=null)((InputMethodManager)a.getSystemService(Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(input.getWindowToken(),0);
  ++generation;input=null;itineraryOpen=true;
  itineraryDay=lastDay==null?0:lastDay.restore(shownOwner,id,cloud.optString("updatedAt"));
  try{itinerary=ItineraryReadModel.from(cloud);}catch(JSONException|RuntimeException e){itinerary=null;}
  recoverPlan();recoverActivity();
  draw();
 }

 // A pending write never becomes a new command. Only a verified canonical result, or explicit
 // removal of the local draft, clears the slot. No effect is applied to the itinerary on tap.
 private String planKey(){return shownOwner+"\n"+id;}
 private boolean planForeground(){
  return itineraryOpen&&cloud!=null&&a.activeSession()!=null&&shownOwner.equals(a.activeSession().ownerId());
 }
 private ItineraryReadModel.Day placed(ItineraryReadModel model,PersonalPlan.Target target){
  if(model==null)return null;
  for(var day:model.days())for(var place:day.targets())if(place.target().equals(target))return day;
  return null;
 }
 private String planDay(PersonalPlan.Target target){
  var day=placed(itinerary,target);
  if(day==null)return target.date()+" · Original day";
  for(var place:day.targets())if(place.target().equals(target))return "Day "+day.number()+" · "+day.date().format(java.time.format.DateTimeFormatter.ofPattern("EEE, d MMM",java.util.Locale.UK))+" · "+place.name();
  return day.dateLabel();
 }
 private void recoverPlan(){
  try{
   var stored=planJournal.read(shownOwner,id);
   var memory=unsyncedForms.get(planKey());
   planPending=stored!=null&&stored.attempted()?stored:memory!=null?memory:stored;
   if(planPending==null)return;
   if(!planPending.attempted()){
    planStatus=memory!=null?"This draft isn’t stored yet. Review it before closing the app.":"Your draft is kept on this device.";
    return;
   }
   var cmd=planPending.recoverableAdd();
   if(cmd==null){
    planStatus="A previous edit is unconfirmed. Retry the original edit to check it.";return;
   }
   if(PersonalPlan.confirmedIn(cloud,cmd,id,shownOwner,cloud.optString("updatedAt"))){
    var day=placed(itinerary,cmd.plan().target());
    if(day!=null){finishConfirmedPlan(day);return;}
    planStatus="This plan no longer matches a current day. Its local copy was kept.";return;
   }
   planStatus="A previous save is unconfirmed. Review or retry the original plan.";
  }catch(Exception ignored){
   journalUnreadable=true;planStatus="The local plan couldn’t be checked. Its copy was kept unchanged.";
  }
 }
 private void startPlan(ItineraryReadModel.Day day,ItineraryReadModel.PlaceDay place){
  if(!planForeground()||busy||journalUnreadable||planPending!=null||placed(itinerary,place.target())!=day)return;
  formBase=PersonalPlanJournal.Record.draft(place.target(),cloud.optString("updatedAt"),new PersonalPlan.Fields("","","",""));
  showPlanForm(formBase,true);
 }
 private PersonalPlan.Saved currentPlan(String planId,PersonalPlan.Target target){
  var day=placed(itinerary,target);
  if(day!=null)for(var plan:day.personal())if(plan.id().equals(planId)&&plan.target().equals(target))return plan;
  return null;
 }
 private void startPlanEdit(PersonalPlan.Saved plan){
  if(!planForeground()||busy||journalUnreadable||planPending!=null||cloud.optString("status").equals("archived")
      ||!plan.equals(currentPlan(plan.id(),plan.target())))return;
  formBase=PersonalPlanJournal.Record.editDraft(plan.id(),plan.target(),cloud.optString("updatedAt"),plan.fields());
  showPlanForm(formBase,true);
 }
 private void reviewPlan(){
  if(!planForeground()||busy||planPending==null)return;
  formBase=planPending;
  boolean editable=!formBase.attempted()&&placed(itinerary,formBase.target())!=null&&formBase.revision().equals(cloud.optString("updatedAt"))
    &&!cloud.optString("status").equals("archived")&&(!formBase.isEdit()||currentPlan(formBase.editPlanId(),formBase.target())!=null);
  if(!editable&&!formBase.attempted())planStatus="The trip changed. This draft is kept for review, not moved to a different day.";
  showPlanForm(formBase,editable);
 }
 private void showPlanForm(PersonalPlanJournal.Record base,boolean editable){
  final long launched=generation;
  final MorroviaApi.Session session=a.activeSession();
  var was=base.isEdit()?currentPlan(base.editPlanId(),base.target()):null;
  planForm.show(planDay(base.target()),base.fields(),base.isEdit(),was==null?null:was.fields(),editable,
   ()->{finishPlanForm();draw();},fields->{
   if(!planForeground()||busy||!Guard.canUse(launched,generation,session,a.activeSession())||formBase!=base)return;
   try{
    var current=itinerary;
    if(!base.revision().equals(cloud.optString("updatedAt"))||placed(current,base.target())==null)return;
    var operation=java.util.UUID.randomUUID().toString();
    if(base.isEdit()){
     if(was==null||!was.equals(currentPlan(base.editPlanId(),base.target())))return;
     planPending=PersonalPlanJournal.Record.edit(PersonalPlan.editRequest(operation,was,base.revision(),fields));
    }else planPending=PersonalPlanJournal.Record.request(PersonalPlan.request(operation,base.revision(),base.target(),fields));
    planForm.dismiss();formBase=null;
    retryPlan();
   }catch(JSONException|IllegalArgumentException ex){
    planStatus="The plan wasn’t sent. Your draft is still here.";
    finishPlanForm();draw();
   }
  });
 }
 private void finishPlanForm(){
  if(formBase==null||!planForm.isOpen())return;
  var fields=planForm.snapshot();
  var base=formBase;formBase=null;planForm.dismiss();
  if(base.attempted()||fields==null||fields.equals(base.fields())||shownOwner.isEmpty()||id==null)return;
  var draft=base.withFields(fields);
  planPending=draft;
  try{
   var old=planJournal.read(shownOwner,id);
   if(old!=null&&old.attempted())throw new IOException("Pending write exists");
   planJournal.write(shownOwner,id,draft);unsyncedForms.remove(planKey());planStatus="Draft kept on this device.";
  }catch(Exception ignored){
   unsyncedForms.put(planKey(),draft);planStatus="Couldn’t keep this draft on disk. Reopen it before closing the app.";
  }
 }
 private void retryPlan(){
  if(!planForeground()||busy||journalUnreadable||planPending==null||!planPending.attempted())return;
  final var session=a.activeSession();final String tripId=id,owner=shownOwner,revision=cloud.optString("updatedAt");
  final var pendingPlan=planPending;
  final PersonalPlan.Command add;
  final PersonalPlan.Edit edit;
  try{
   add=pendingPlan.recoverableAdd();
   edit=pendingPlan.isEdit()?PersonalPlan.parseEdit(pendingPlan.editPlanId(),pendingPlan.body()):null;
   if(add==null&&edit==null)throw new IOException("Missing pending operation");
   var current=planJournal.read(owner,tripId);
   if(current!=null&&current.attempted()&&!current.equals(pendingPlan))throw new IOException("Pending write changed");
   if(!pendingPlan.equals(current))planJournal.write(owner,tripId,pendingPlan);
   unsyncedForms.remove(planKey());
  }catch(Exception ignored){
   unsyncedForms.put(planKey(),pendingPlan);
   planStatus="Couldn’t protect the plan on this device. Nothing was sent.";draw();return;
  }
  ++generation;planStatus="Saving plan…";busy=true;draw();
  request(session,()->edit!=null?api.editPersonalPlan(session,tripId,edit.plan().id(),edit.body()):api.createPersonalPlan(session,tripId,add.body()),reply->{
   if(reply!=null&&reply.successful())try{
    var envelope=new JSONObject(reply.body());
    JSONObject result=edit!=null?PersonalPlan.editAck(reply.status(),envelope,edit,tripId,owner,revision):
       PersonalPlan.ack(reply.status(),envelope,add,tripId,owner,revision);
    var next=ItineraryReadModel.from(result);var expected=edit!=null?edit.plan():add.plan();
    var day=placed(next,expected.target());
    if(day==null||!day.personal().contains(expected))throw new JSONException("Plan doesn’t belong to a current day");
    cloud=result;overview=null;itinerary=next;
    finishConfirmedPlan(day);
   }catch(Exception ignored){planStatus="The save couldn’t be confirmed. Your original plan was kept.";}
   else if(reply!=null&&reply.status()==409)planStatus="The trip changed or this plan conflicts. Your original plan was kept.";
   else planStatus="The save wasn’t confirmed. Retry will use the same plan.";
   draw();
  });
 }
 private void finishConfirmedPlan(ItineraryReadModel.Day day)throws Exception{
  boolean edited=planPending.isEdit();
  planJournal.remove(shownOwner,id,planPending);
  unsyncedForms.remove(planKey());planPending=null;itineraryDay=day.number();
  planStatus=(edited?"Changes saved to Day ":"Saved to Day ")+day.number()+".";
 }
 private void offerDiscardPlan(){
  if(!planForeground()||busy||planPending==null)return;
  final var pending=planPending;final long opened=generation;final var session=a.activeSession();
  dialog=new AlertDialog.Builder(a).setTitle("Remove local draft?")
   .setMessage(pending.attempted()?(pending.isEdit()
    ?"This only removes the local copy. If the edit reached Morrovia, the saved plan may already have changed. Reopen the trip before trying again."
    :"This only removes the local copy. If the save reached Morrovia, the plan may already be in your itinerary. Reopen the trip before adding it again.")
    :"This only removes the draft on this device.")
   .setNegativeButton("Keep draft",null).setPositiveButton("Remove local draft",(d,w)->{
    if(!Guard.canUse(opened,generation,session,a.activeSession())||!planForeground()||planPending!=pending)return;
    try{
     var onDisk=planJournal.read(shownOwner,id);
     if(onDisk!=null){
      if(onDisk.attempted()&&!onDisk.equals(pending))throw new IOException("Pending write changed");
      planJournal.remove(shownOwner,id,onDisk);
     }
     unsyncedForms.remove(planKey());planPending=null;planStatus="";
    }catch(Exception ignored){planStatus="The local draft couldn’t be removed. It’s still here.";}
    draw();
   }).create();dialog.show();
 }
 private boolean readableActivityJournal(){return !activityJournalUnreadable&&activityPending==null;}
 private void recoverActivity(){
  try{
   activityPending=activityJournal.read(shownOwner,id);
   if(activityPending!=null)activityStatus="An activity save is unconfirmed: "+activityPending.title()+". "+planDay(activityPending.target());
  }catch(Exception ignored){activityJournalUnreadable=true;activityStatus="The activity draft couldn’t be read. Its private copy was kept unchanged.";}
 }
 private void startActivityPicker(ItineraryReadModel.Day day,ItineraryReadModel.PlaceDay place){
  if(!planForeground()||busy||!readableActivityJournal()||journalUnreadable||planPending!=null||placed(itinerary,place.target())!=day)return;
  activityTarget=place.target();loadActivities();
 }
 private void closeActivityPicker(){
  if(activityTarget==null)return;
  ++generation;busy=false;activityTarget=null;activityPanel.clear();draw();
 }
 private void loadActivities(){
  if(!planForeground()||busy||activityTarget==null||placed(itinerary,activityTarget)==null)return;
  final var session=a.activeSession();final var target=activityTarget;
  final String trip=id,revision=cloud.optString("updatedAt"),title=cloud.optString("title","Your trip"),dayLabel=planDay(target),body;
  try{body=new JSONObject().put("expectedRevision",revision).put("dayId",target.dayId()).put("stopId",target.stopId()).put("date",target.date()).toString();}
  catch(JSONException failure){closeActivityPicker();return;}
  long opened=++generation;busy=true;
  activityPanel.show(title,dayLabel,null,"Finding activities…",null,this::closeActivityPicker,null);
  request(session,()->api.activities(session,trip,body),reply->{
   if(activityTarget!=target||!planForeground()||!revision.equals(cloud.optString("updatedAt")))return;
   ActivityInventoryReadModel model=null;String text="Activities couldn’t be loaded.";boolean retry=true;
   if(reply!=null&&reply.status()==409){text="This trip changed. Reopen it to see activities for the current day.";retry=false;}
   else if(reply!=null)try{
    var json=new JSONObject(reply.body());
    model=ActivityInventoryReadModel.from(json,trip,revision,target.dayId(),target.stopId(),target.date());
    text="";retry=json.optBoolean("retryable",false)&&reply.status()!=429;
   }catch(JSONException|RuntimeException ignored){}
   final var snapshot=model;
   activityPanel.show(title,dayLabel,model,text,retry?this::loadActivities:null,this::closeActivityPicker,
    selected->{if(snapshot!=null&&Guard.canUse(opened,generation,session,a.activeSession())&&activityTarget==target
       &&planForeground()&&revision.equals(cloud.optString("updatedAt")))selectActivity(target,revision,selected);});
  });
 }
 private void selectActivity(PersonalPlan.Target target,String revision,ActivityInventoryReadModel.Activity selected){
  if(!planForeground()||busy||activityTarget!=target||!readableActivityJournal()||planPending!=null||!revision.equals(cloud.optString("updatedAt"))
     ||placed(itinerary,target)==null||cloud.optString("status").equals("archived")||selected.selectionToken()==null)return;
  try{
   final var command=MobileActivityAdd.request(java.util.UUID.randomUUID().toString(),revision,target,selected.id(),selected.title(),selected.selectionToken());
   activityJournal.write(shownOwner,id,command);activityPending=command;
   activityTarget=null;activityPanel.clear();retryActivity();
  }catch(Exception ignored){activityStatus="Couldn’t protect the selected activity on this device. Nothing was sent.";closeActivityPicker();}
 }
 private void retryActivity(){
  if(!planForeground()||busy||activityJournalUnreadable||activityPending==null)return;
  final var command=activityPending;final var session=a.activeSession();final String trip=id,owner=shownOwner,revision=cloud.optString("updatedAt");
  try{if(!command.equals(activityJournal.read(owner,trip)))throw new IOException("Activity journal changed");}
  catch(Exception ignored){activityStatus="Couldn’t check the original activity save. Nothing was sent.";draw();return;}
  ++generation;busy=true;activityStatus="Adding activity…";draw();
  request(session,()->api.addActivity(session,trip,command.target().dayId(),command.body()),reply->{
   if(reply!=null&&reply.successful())try{
    var envelope=new JSONObject(reply.body());
    var ack=MobileActivityAdd.ack(reply.status(),envelope,command,trip,owner,revision);
    var saved=ack.trip();var next=ItineraryReadModel.from(saved);var day=placed(next,command.target());
    if(day==null)throw new JSONException("Activity placement no longer belongs to this day");
    activityJournal.removeConfirmed(owner,trip,command,ack);
    cloud=saved;overview=null;itinerary=next;itineraryDay=day.number();activityPending=null;
    activityStatus="Added to Day "+day.number()+": "+envelope.getJSONObject("idea").getString("title")+". No booking was made.";
   }catch(Exception ignored){activityStatus="The activity save couldn’t be confirmed. Your original selection was kept.";}
   else if(reply!=null&&reply.status()==409){
    String reason="";try{reason=new JSONObject(reply.body()).optString("reason");}catch(JSONException ignored){}
    activityStatus=switch(reason){case "selection-expired"->"This activity selection has expired. Reopen the trip before choosing it again.";
     case "already-planned"->"This activity is already on the selected day. Reopen the trip to see it.";
     case "other-day"->"This activity is already on a different day. Nothing was moved.";
     default->"The trip changed or the activity conflicts. Nothing was overwritten.";};
   }else activityStatus="The activity wasn’t confirmed. Retry will use the same selection.";
   draw();
  });
 }
 private void offerDiscardActivity(){
  if(!planForeground()||busy||activityPending==null)return;
  final var command=activityPending;final var session=a.activeSession();final long opened=generation;
  dialog=new AlertDialog.Builder(a).setTitle("Remove local activity draft?")
   .setMessage("This removes only the draft on this device. An activity may have been saved already. Reopen your trip before trying again.")
   .setNegativeButton("Keep draft",null).setPositiveButton("Remove local draft",(d,w)->{
    if(!Guard.canUse(opened,generation,session,a.activeSession())||!planForeground()||activityPending!=command)return;
    try{activityJournal.discard(shownOwner,id,command);activityPending=null;activityStatus="Local draft removed. Reopen the trip to see the current itinerary.";}
    catch(Exception ignored){activityStatus="Couldn’t remove the local activity draft. It is still here.";}
    draw();
   }).create();dialog.show();
 }
 /** Owner snapshots are kept only while the corresponding foreground session is active. */
 private void clearStays(){staysOpen=false;stays=null;staysStatus="";staySelectionStatus="";stayJournalUnreadable=false;stayPending=null;choosingStay=null;preferredStayStop=null;stayChoicesPanel.clear();staysPanel.clear();}
 private void backFromStays(){if(staysOpen)goToTab(WorkspaceNav.Tab.OVERVIEW);}
 private void refreshStays(){
  var session=a.activeSession();
  if(session!=null&&staysOpen&&!busy&&id!=null&&session.ownerId().equals(shownOwner))open(session,id,false,false,false,true);
 }
 private void readStays(){readStays(false);}
 private void readStays(boolean titleCheckpointed){
  var session=a.activeSession();
  if(session==null||busy||cloud==null||!mode.equals("trip")||!session.ownerId().equals(shownOwner))return;
  if(!titleCheckpointed&&!checkpointPending()){notice("Couldn’t keep your trip title edit. Keep this trip open and try again.");return;}
  if(input!=null)((InputMethodManager)a.getSystemService(Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(input.getWindowToken(),0);
  fetchSavedStays(session);
 }
 private void fetchSavedStays(MorroviaApi.Session session){
  final String requested=id,revision=cloud.optString("updatedAt");
  ++generation;staysOpen=true;stays=null;staysStatus="Loading saved stays…";busy=true;input=null;draw();
  request(session,()->api.openStays(session,requested),reply->{
   staysStatus="Saved stays couldn’t be loaded.";
   if(reply!=null&&reply.successful())try{
    JSONObject value=new JSONObject(reply.body()).getJSONObject("stays");
    if(TransportDisplay.forCurrent(value.optString("tripId"),value.optString("revision"),requested,revision)){
     stays=StaysReadModel.from(value,requested,revision);staysStatus="";
     recoverStayPlan();
    }else staysStatus="This trip changed. Refresh it to see the current stays.";
   }catch(JSONException|RuntimeException ignored){}
   draw();
  });
 }
 private boolean staysForeground(){return staysOpen&&cloud!=null&&a.activeSession()!=null&&shownOwner.equals(a.activeSession().ownerId());}
 private void recoverStayPlan(){
  try{stayPending=stayJournal.read(shownOwner,id);if(stayPending!=null)staySelectionStatus="A planned stay is unconfirmed: "+stayPending.name()+". Retry this exact save or remove its local draft.";}
  catch(Exception e){stayJournalUnreadable=true;staySelectionStatus="The original stay draft couldn’t be checked. It was kept unchanged.";}
 }
 private void startStayChoices(StaysReadModel.Stop choice){
  if(!staysForeground()||busy||stayPending!=null||stayJournalUnreadable||stays==null||!stays.stops().contains(choice)||choice.checkIn()==null||choice.checkOut()==null)return;
  choosingStay=choice;loadStayChoices();
 }
 private void closeStayChoices(){
  if(choosingStay==null)return;
  ++generation;busy=false;choosingStay=null;stayChoicesPanel.clear();draw();
 }
 private void loadStayChoices(){
  if(!staysForeground()||busy||choosingStay==null||stays==null)return;
  final var stop=choosingStay;final var session=a.activeSession();final String trip=id, title="Stays in "+stop.name();
  final MobileStayPlan.Scope scope;final String body;
  try{scope=new MobileStayPlan.Scope(cloud.getString("updatedAt"),stop.id(),stop.checkIn(),stop.checkOut(),cloud.getInt("travellers"));body=scope.body().toString();}
  catch(Exception invalid){closeStayChoices();return;}
  busy=true;long opened=++generation;
  stayChoicesPanel.show(title,null,"Finding mapped stays…",null,this::closeStayChoices,null);
  request(session,()->api.stayChoices(session,trip,body),reply->{
   if(!staysForeground()||choosingStay!=stop||!scope.revision().equals(cloud.optString("updatedAt")))return;
   StayChoicesReadModel model=null;String text="Mapped stays couldn’t be loaded.";boolean retry=true;
   if(reply!=null&&reply.status()==409){text="This trip changed. Reopen it to see the current stop dates.";retry=false;}
   else if(reply!=null)try{
    model=StayChoicesReadModel.from(new JSONObject(reply.body()),trip,scope.revision(),scope.stopId(),scope.checkIn(),scope.checkOut(),scope.travellers());
    text="";retry="unavailable".equals(model.state());
   }catch(Exception invalid){}
   final var snapshot=model;
   stayChoicesPanel.show(title,model,text,retry?this::loadStayChoices:null,this::closeStayChoices,selection->{
    if(snapshot!=null&&snapshot.candidates().contains(selection)&&Guard.canUse(opened,generation,session,a.activeSession())&&choosingStay==stop)
     selectStay(scope,selection);
   });
  });
 }
 private void selectStay(MobileStayPlan.Scope scope,StayChoicesReadModel.Candidate selected){
  if(!staysForeground()||busy||choosingStay==null||stayPending!=null||stayJournalUnreadable||!scope.revision().equals(cloud.optString("updatedAt"))||selected.selectionToken()==null)return;
  if(choosingStay.stay()!=null){
   final var visit=choosingStay;final var session=a.activeSession();final long opened=generation;
   dialog=new AlertDialog.Builder(a).setTitle("Replace planned stay?")
    .setMessage("Replace "+visit.stay().name()+" with "+selected.name()+" for this visit? This won’t book either property.")
    .setNegativeButton("Keep current stay",null).setPositiveButton("Replace planned stay",(d,w)->{
     if(Guard.canUse(opened,generation,session,a.activeSession())&&choosingStay==visit)saveStayChoice(scope,selected);
    }).create();dialog.show();return;
  }
  saveStayChoice(scope,selected);
 }
 private void saveStayChoice(MobileStayPlan.Scope scope,StayChoicesReadModel.Candidate selected){
  if(!staysForeground()||busy||choosingStay==null||stayPending!=null||stayJournalUnreadable||!scope.revision().equals(cloud.optString("updatedAt")))return;
  try{
   var command=MobileStayPlan.request(scope,selected);stayJournal.write(shownOwner,id,command);stayPending=command;
   choosingStay=null;stayChoicesPanel.clear();retryStayPlan();
  }catch(Exception failure){staySelectionStatus="Couldn’t protect this choice on the device. Nothing was sent.";closeStayChoices();}
 }
 private void retryStayPlan(){
  if(!staysForeground()||busy||stayPending==null||stayJournalUnreadable)return;
  final var command=stayPending;final var session=a.activeSession();final String trip=id, owner=shownOwner, revision=cloud.optString("updatedAt");
  try{if(!command.equals(stayJournal.read(owner,trip)))throw new IOException("Stay plan draft changed");}
  catch(Exception invalid){staySelectionStatus="Couldn’t verify the pending stay. Nothing was sent.";draw();return;}
  ++generation;busy=true;staySelectionStatus="Saving planned stay…";draw();
  request(session,()->api.planStay(session,trip,command.body()),reply->{
   if(reply!=null&&reply.successful())try{
    var proof=MobileStayPlan.ack(reply.status(),new JSONObject(reply.body()),command,trip,owner,revision);
    var saved=proof.trip();stayJournal.removeConfirmed(owner,trip,command,proof);stayPending=null;cloud=saved;overview=null;
    preferredStayStop=command.scope().stopId();staySelectionStatus="Planned stay saved: "+command.name()+". Not booked.";
    fetchSavedStays(session);return;
   }catch(Exception invalid){staySelectionStatus="The save couldn’t be verified. The original choice was kept.";}
   else if(reply!=null&&reply.status()==409)staySelectionStatus="The trip, stay or dates changed. Nothing was overwritten; the original choice was kept.";
   else staySelectionStatus="The save wasn’t confirmed. Retry will use the same property and dates.";
   draw();
  });
 }
 private void discardStayPlan(){
  if(!staysForeground()||busy||stayPending==null)return;
  final var command=stayPending;final var session=a.activeSession();final long opened=generation;
  dialog=new AlertDialog.Builder(a).setTitle("Remove local stay draft?")
   .setMessage("This removes only the draft on this device. A planned stay may already be saved in your trip.")
   .setNegativeButton("Keep draft",null).setPositiveButton("Remove local draft",(d,w)->{
    if(!Guard.canUse(opened,generation,session,a.activeSession())||!staysForeground()||stayPending!=command)return;
    try{stayJournal.discard(shownOwner,id,command);stayPending=null;staySelectionStatus="Local draft removed. Refresh to check the current trip.";}
    catch(Exception invalid){staySelectionStatus="Couldn’t remove the local draft. It is still here.";}
    draw();
   }).create();dialog.show();
 }
 private void clearMap(){clearMap(false);}
 private void clearMap(boolean keepBookmark){
  mapOpen=false;routeMap=null;mapStatus="";
  if(keepBookmark)mapPanel.detach();else mapPanel.clear();
 }
 private void backFromMap(){if(mapOpen)goToTab(WorkspaceNav.back(WorkspaceNav.Tab.MAP,false));}
 private void refreshMap(){
  var session=a.activeSession();
  if(session!=null&&mapOpen&&!busy&&id!=null&&session.ownerId().equals(shownOwner))open(session,id,false,false,true);
 }
 private void readMap(){readMap(false);}
 private void readMap(boolean titleCheckpointed){
  var session=a.activeSession();
  if(session==null||busy||cloud==null||!mode.equals("trip")||!session.ownerId().equals(shownOwner))return;
  if(!titleCheckpointed&&!checkpointPending()){notice("Couldn’t keep your trip title edit. Keep this trip open and try again.");return;}
  if(input!=null)((InputMethodManager)a.getSystemService(Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(input.getWindowToken(),0);
  final String requested=id,revision=cloud.optString("updatedAt");
  ++generation;mapOpen=true;routeMap=null;mapStatus="Loading route map…";busy=true;input=null;draw();
  request(session,()->api.openRouteMap(session,requested),reply->{
   mapStatus="Route map couldn’t be loaded.";
   if(reply!=null&&reply.successful())try{
    JSONObject value=new JSONObject(reply.body()).getJSONObject("routeMap");
    if(TransportDisplay.forCurrent(value.optString("tripId"),value.optString("revision"),requested,revision)){
     routeMap=RouteMapReadModel.from(value,requested,revision);mapStatus="";
    }else mapStatus="This trip changed. Refresh it to see the current route.";
   }catch(JSONException|RuntimeException ignored){}
   draw();
  });
 }
 private void transportFromMap(RouteMapReadModel shown,String legId){
  var session=a.activeSession();
  if(session==null||busy||cloud==null||!mapOpen||transportOpen||routeMap==null||routeMap!=shown
     ||!session.ownerId().equals(shownOwner)||!TransportDisplay.forCurrent(shown.tripId(),shown.revision(),id,cloud.optString("updatedAt"))
     ||shown.legs().stream().noneMatch(leg->leg.id().equals(legId)))return;
  ++generation;transportOpen=true;transportFromMap=true;transport=shown.transport();transportFocusLeg=legId;transportStatus="";
  recoverTransportMark();draw();
 }
 private void clearTransport(){
  transportOpen=false;transportFromMap=false;transport=null;transportStatus="";transportFocusLeg=null;transportPanel.clear();
  transportMarkPending=null;transportMarkUnreadable=false;transportMarkStatus="";
 }
 private void backFromTransport(){
  if(!transportOpen)return;
  if(WorkspaceNav.back(WorkspaceNav.Tab.TRANSPORT,transportFromMap)==WorkspaceNav.Tab.MAP){
   ++generation;busy=false;clearTransport();
   if(routeMap==null)readMap(true);else draw();
  }else goToTab(WorkspaceNav.Tab.OVERVIEW);
 }
 private void readTransport(){readTransport(false);}
 private void readTransport(boolean titleCheckpointed){
  var s=a.activeSession();
  if(s==null||busy||cloud==null||!mode.equals("trip")||!s.ownerId().equals(shownOwner))return;
  if(!titleCheckpointed&&!checkpointPending()){notice("Couldn’t keep your trip title edit. Keep this trip open and try again.");return;}
  if(input!=null)((InputMethodManager)a.getSystemService(Context.INPUT_METHOD_SERVICE)).hideSoftInputFromWindow(input.getWindowToken(),0);
  transportOpen=true;recoverTransportMark();fetchTransport(s);
 }
 private void fetchTransport(MorroviaApi.Session s){
  final String requested=id,revision=cloud.optString("updatedAt");
  ++generation;transport=null;transportStatus="Loading transport…";busy=true;input=null;draw();
  request(s,()->api.openTransport(s,requested),reply->{
   transportStatus="";
   if(reply!=null&&reply.successful())try{
    JSONObject data=new JSONObject(reply.body()).getJSONObject("transport");
    if(TransportDisplay.forCurrent(data.optString("tripId"),data.optString("revision"),requested,revision))
     transport=TransportReadModel.from(data);
    else transportStatus="This trip changed. Refresh it to see current transport.";
   }catch(JSONException|RuntimeException e){transportStatus="Transport couldn’t be loaded.";}
   else transportStatus="Transport couldn’t be loaded.";
   draw();
  });
 }
 private boolean transportForeground(){
  var s=a.activeSession();
  return transportOpen&&cloud!=null&&s!=null&&shownOwner.equals(s.ownerId());
 }
 private void recoverTransportMark(){
  try{
   transportMarkPending=transportMarkJournal.read(shownOwner,id);
   if(transportMarkPending!=null)transportMarkStatus="A booking mark is unconfirmed. Retry the original mark or remove its local draft.";
  }catch(Exception invalid){
   transportMarkUnreadable=true;transportMarkStatus="The local booking mark couldn’t be checked. It was kept unchanged.";
  }
 }
 private void offerTransportMark(TransportReadModel.Leg leg){
  if(!transportForeground()||busy||transportMarkPending!=null||transportMarkUnreadable||transport==null
     ||!transport.legs().contains(leg)||!leg.canMark())return;
  final var source=transport;final var s=a.activeSession();final long opened=generation;
  final String revision=cloud.optString("updatedAt");
  dialog=new AlertDialog.Builder(a).setTitle("Mark this connection as booked?")
   .setMessage(leg.from()+" → "+leg.to()+" · "+TransportDisplay.dateLabel(leg.date())+
     "\n\nThis records a booking you already made. It doesn’t book or pay for travel.")
   .setNegativeButton("Cancel",null).setPositiveButton("Mark as booked",(d,w)->{
    if(!Guard.canUse(opened,generation,s,a.activeSession())||!transportForeground()||busy||transport!=source||!revision.equals(cloud.optString("updatedAt"))
       ||transportMarkPending!=null||transportMarkUnreadable)return;
    try{
     var scope=new MobileTransportMark.Scope(revision,leg.id(),leg.mode(),leg.fromId(),leg.toId(),leg.date());
     var command=MobileTransportMark.request(scope);
     transportMarkJournal.write(shownOwner,id,command);transportMarkPending=command;
     retryTransportMark();
    }catch(Exception invalid){transportMarkStatus="Couldn’t protect this booking mark on the device. Nothing was sent.";draw();}
   }).create();dialog.show();
 }
 private void retryTransportMark(){
  if(!transportForeground()||busy||transportMarkPending==null||transportMarkUnreadable)return;
  final var command=transportMarkPending;final var s=a.activeSession();final String trip=id,owner=shownOwner,revision=cloud.optString("updatedAt");
  try{if(!command.equals(transportMarkJournal.read(owner,trip)))throw new IOException("Transport mark draft changed");}
  catch(Exception invalid){transportMarkStatus="Couldn’t verify the pending mark. Nothing was sent.";draw();return;}
  ++generation;busy=true;transportFocusLeg=command.scope().legId();transportMarkStatus="Saving booking mark…";draw();
  request(s,()->api.markTransport(s,trip,command.body()),reply->{
   if(reply!=null&&reply.successful())try{
    var receipt=MobileTransportMark.ack(reply.status(),new JSONObject(reply.body()),command,trip,owner,revision);
    transportMarkJournal.removeConfirmed(owner,trip,command,receipt);
    var confirmed=receipt.trip();
    if(transportFromMap)mapPanel.retainAfterConfirmedMark(owner,trip,confirmed.getString("updatedAt"),command.scope());
    cloud=confirmed;overview=null;routeMap=null;transportMarkPending=null;
    transportMarkStatus="Marked as booked.";
    fetchTransport(s);return;
   }catch(Exception invalid){transportMarkStatus="The mark couldn’t be verified. Its original draft was kept.";}
   else if(reply!=null&&reply.status()==409)transportMarkStatus="The connection or trip changed. Nothing was overwritten; the original mark was kept.";
   else transportMarkStatus="The mark wasn’t confirmed. Retry will use the same connection.";
   draw();
  });
 }
 private void discardTransportMark(){
  if(!transportForeground()||busy||transportMarkPending==null)return;
  final var command=transportMarkPending;final var s=a.activeSession();final long opened=generation;
  dialog=new AlertDialog.Builder(a).setTitle("Remove the local booking mark draft?")
   .setMessage("This removes only the draft from this device. The mark might already be saved in Morrovia. It does not cancel a booking.")
   .setNegativeButton("Keep draft",null).setPositiveButton("Remove local draft",(d,w)->{
    if(!Guard.canUse(opened,generation,s,a.activeSession())||!transportForeground()||transportMarkPending!=command)return;
    try{transportMarkJournal.discard(shownOwner,id,command);transportMarkPending=null;transportMarkStatus="Local draft removed. Reopen the trip to check its current status.";}
    catch(Exception invalid){transportMarkStatus="Couldn’t remove the local draft. It is still here.";}
    draw();
   }).create();dialog.show();
 }
 private void refreshTransport(){
  var s=a.activeSession();
  if(s==null||!transportForeground()||busy||id==null)return;
  if(!transportFromMap){open(s,id,true);return;}
  // A mark may be saved even if the following read fails. Refresh with the same
  // Map/leg context; never show/accept actions from the old revision.
  final String requested=id;
  ++generation;busy=true;transportStatus="Refreshing transport…";draw();
  request(s,()->api.openOverview(s,requested),reply->{
   transportStatus="Transport couldn’t be refreshed.";
   if(reply!=null&&reply.successful())try{
    var data=new JSONObject(reply.body());
    var trip=owned(data.getJSONObject("trip"),s.ownerId(),requested);
    var snapshot=data.getJSONObject("overview");
    if(TransportDisplay.forCurrent(snapshot.optString("tripId"),snapshot.optString("revision"),requested,trip.optString("updatedAt"))){
     var refreshed=OverviewReadModel.from(snapshot);
     cloud=trip;overview=refreshed;routeMap=null;fetchTransport(s);return;
    }
   }catch(JSONException|RuntimeException invalid){}
   draw();
  });
 }

 private void saveTitle(){
  var s=a.activeSession();
  if(s==null||busy||cloud==null||!s.ownerId().equals(shownOwner)||pendingUnreadable||pending==null)return;
  final Pending edit=pending;
  String base=cloud.optString("updatedAt");
  if(!base.equals(edit.revision()))return;
  String title=edit.title().trim();
  if(title.isEmpty()||title.equals(cloud.optString("title"))){status="Enter a different trip title.";draw();return;}
  if(!checkpointPending()){status="Couldn’t keep the edit on this device. Nothing was sent.";draw();return;}
  final String json,requested=id;
  try{json=new JSONObject(cloud.toString()).put("title",title).toString();}
  catch(JSONException e){return;}
  busy=true;status="Saving…";draw();
  request(s,()->api.updateTrip(s,requested,json),reply->{
   if(reply!=null&&reply.successful()){
    JSONObject doc=owned(new JSONObject(reply.body()).getJSONObject("trip"),s.ownerId(),requested);
    if(!Guard.confirmed(base,doc.getString("updatedAt"),title,doc.getString("title")))throw new JSONException("Save not acknowledged");
    // The field was disabled during the write; only its validated cloud ack can clear the journal.
    if(edit.equals(pending)){editFile().delete();failedCheckpoints.remove(editKey());pending=null;}
    cloud=doc;overview=null;titleEditing=false;status=SAVED;loadOverview();return;
   }else status=failure(reply,"The save wasn’t confirmed. Your edit is still here.");
   draw();
  });
 }

 private void request(MorroviaApi.Session captured,Call send,Finish finish){
  long started=generation;
  io.execute(()->{
   // Do not retry or dispatch a request left in the worker queue after leaving the screen/account.
   if(!Guard.canUse(started,generation,captured,a.activeSession()))return;
   MorroviaApi.Reply result=null;
   try{result=send.run();}catch(IOException|RuntimeException ignored){}
   final MorroviaApi.Reply reply=result;
   a.runOnUiThread(()->{
    if(a.isDestroyed()||!Guard.canUse(started,generation,captured,a.activeSession()))return;
    busy=false;
    if(reply!=null&&(reply.status()==401||reply.status()==403)){a.ownerAuthRejected(captured);return;}
    try{finish.run(reply);}
    catch(JSONException|IOException|RuntimeException e){
     if(!"trip".equals(mode)){trips=null;cloud=null;overview=null;titleEditing=false;}
     status="Morrovia couldn’t confirm this request. No local draft was removed.";draw();
    }
   });
  });
 }

 private static String failure(MorroviaApi.Reply reply,String fallback){
  int code=reply==null?0:reply.status();
  if(code==401||code==403)return "Your account couldn’t be verified. Your draft is still here.";
  if(code==409)return "The cloud copy changed. Your draft is still here.";
  return fallback;
 }

 private void draw(){
  if(itineraryOpen){
   if(a.activeSession()==null||!shownOwner.equals(a.activeSession().ownerId())||cloud==null){clearVisible();return;}
   boolean editable=!busy&&!journalUnreadable&&planPending==null&&readableActivityJournal()&&!cloud.optString("status").equals("archived");
   final String renderedOwner=shownOwner,renderedTrip=id,renderedRevision=cloud.optString("updatedAt");
   itineraryPanel.show(cloud.optString("title","Your trip"),itinerary,this::backFromItinerary,"Back to Overview",
      itineraryDay,editable?this::startPlan:null,editable?this::startPlanEdit:null,editable?this::startActivityPicker:null,
      day->{if(planForeground()&&renderedOwner.equals(shownOwner)&&renderedTrip.equals(id)&&renderedRevision.equals(cloud.optString("updatedAt"))){
       itineraryDay=day;lastDay=new WorkspaceNav.DayBookmark(shownOwner,id,renderedRevision,day);
      }},activityStatus.isBlank()?planStatus:activityStatus,
      planPending!=null&&planPending.attempted()?"Review pending plan":"Review local draft",
      !busy&&planPending!=null?this::reviewPlan:null,
      !busy&&planPending!=null&&planPending.attempted()?this::retryPlan:null,
      !busy&&planPending!=null?this::offerDiscardPlan:null,
      !busy&&activityPending!=null?this::retryActivity:null,!busy&&activityPending!=null?this::offerDiscardActivity:null,this::attachDock);
   return;
  }
  if(transportOpen){
   if(a.activeSession()==null||!shownOwner.equals(a.activeSession().ownerId())||cloud==null){clearVisible();return;}
   transportPanel.show(cloud.optString("title","Your trip"),transport,transportStatus,TransportDisplay.canRefresh(busy,transportFromMap,transport!=null)?this::refreshTransport:null,this::backFromTransport,transportFocusLeg,transportFromMap?"Back to Map":"Back to Overview",
      transportMarkStatus,!busy&&transportMarkPending!=null?this::retryTransportMark:null,!busy&&transportMarkPending!=null?this::discardTransportMark:null,
      !busy&&transportMarkPending==null&&!transportMarkUnreadable?this::offerTransportMark:null);
   attachDock();
   return;
  }
  if(mapOpen){
   if(a.activeSession()==null||!shownOwner.equals(a.activeSession().ownerId())||cloud==null){clearVisible();return;}
   RouteMapReadModel shown=routeMap;
   mapPanel.show(cloud.optString("title","Your trip"),shown,mapStatus,busy?null:this::refreshMap,this::backFromMap,leg->transportFromMap(shown,leg));
   attachDock();
   return;
  }
  if(staysOpen){
   if(a.activeSession()==null||!shownOwner.equals(a.activeSession().ownerId())||cloud==null){clearVisible();return;}
   staysPanel.show(cloud.optString("title","Your trip"),stays,staysStatus,busy?null:this::refreshStays,this::backFromStays,
      preferredStayStop,staySelectionStatus,!busy&&stayPending==null&&!stayJournalUnreadable&&!cloud.optString("status").equals("archived")?this::startStayChoices:null,
      !busy&&stayPending!=null?this::retryStayPlan:null,!busy&&stayPending!=null?this::discardStayPlan:null);
   if(stays!=null)preferredStayStop=null;
   return;
  }
  if(mode.equals("private")){a.initialise("owner-private");return;}
  boolean editing=mode.equals("trip")&&cloud!=null;
  if(editing&&(a.activeSession()==null||!shownOwner.equals(a.activeSession().ownerId()))){clearVisible();return;}
  boolean promotion=mode.equals("promote");
  a.initialise("owner-"+mode,editing?overviewPanel.header(titleEditing?"Edit trip title":"Overview",cloud.optString("title","Your trip"),this::back,titleEditing?"Back to Overview":"Back to My Trips"):null);
  if(!editing)a.header(promotion?"Save trip":"My Trips","",()->{
   if(promotion){mode="";shownOwner="";++generation;a.itinerary();}
   else if(mode.equals("opening"))list();
   else leave();
  });
  if(editing){
   if(!titleEditing){
    if(overview!=null)overviewPanel.show(a.body,overview,busy?null:this::readItinerary,busy?null:this::readTransport,busy?null:this::readStays);
    else{
     label(busy?"Loading overview…":"Overview couldn't be loaded.");
     if(!busy)button("Reopen trip",()->{var s=a.activeSession();if(s!=null&&shownOwner.equals(s.ownerId())&&checkpointPending())open(s,id);});
    }
    if(pending!=null&&!busy)button("Review local title edit",()->{titleEditing=true;draw();});
    if(!status.isBlank())label(status);
    attachDock();
    return;
   }
   String current=cloud.optString("title","Trip");
   label("Trip title");
   boolean stale=pending!=null&&!pending.revision().equals(cloud.optString("updatedAt"));
   var field=new EditText(a);
   field.setSingleLine(true);field.setHint("Trip title");field.setFilters(new InputFilter[]{new InputFilter.LengthFilter(160)});
   field.setSaveEnabled(false);field.setText(pending==null?current:pending.title());field.setEnabled(!busy&&!pendingUnreadable);input=field;
   a.put(a.body,field,-2);
   field.addTextChangedListener(new TextWatcher(){
    public void beforeTextChanged(CharSequence s,int start,int count,int after){}
    public void onTextChanged(CharSequence s,int start,int before,int count){
     if(!busy&&input==field)pending=new Pending(pending==null?cloud.optString("updatedAt"):pending.revision(),s.toString());
    }
    public void afterTextChanged(Editable value){}
   });
   if(stale){
    label("Cloud title: "+current);
    label("Your local edit was kept. Review the cloud title before saving again.");
    button("Keep my title for this version",()->{
     pending=new Pending(cloud.optString("updatedAt"),pending.title());
     status=checkpointPending()?"Review your title, then save.":"Couldn’t keep this edit on this device.";draw();
    });
   }
   a.footer(busy?"Saving…":"Save changes",busy||stale||pendingUnreadable?null:this::saveTitle);
  }else if(mode.equals("list")){
   if(trips!=null)for(int i=0;i<trips.length();i++){
    var trip=trips.optJSONObject(i);
    if(trip!=null){String key=trip.optString("id");var s=a.activeSession();button(trip.optString("title","Trip"),()->{if(s!=null)open(s,key);});}
   }
   else if(!busy)button("Try again",this::list);
  }else if(mode.equals("opening")&&!busy&&id!=null){
   final String target=id;final boolean restoreTransport=returnTransport,restoreItinerary=returnItinerary,restoreMap=returnMap,restoreStays=returnStays;
   button("Try again",()->{
    var s=a.activeSession();
    if(s!=null&&shownOwner.equals(s.ownerId()))open(s,target,restoreTransport,restoreItinerary,restoreMap,restoreStays);
   });
  }
  if(!status.isBlank())label(status);
 }

 private void label(String msg){a.gap(a.body,8);a.put(a.body,a.text(msg,14,PlannerActivity.INK_SOFT,false),-2);}
 private void button(String text,Runnable r){a.gap(a.body,8);a.put(a.body,a.btn(text,false,r),-2);}
 private void notice(String message){
  dialog=new AlertDialog.Builder(a).setMessage(message).setPositiveButton("OK",null).create();
  dialog.show();
 }

 private String editKey(){return shownOwner+"\n"+id;}
 private AtomicFile editFile(){return file("title",editKey());}
 private boolean checkpointPending(){
  if(pending==null||pendingUnreadable||shownOwner.isEmpty()||id==null)return true;
  try{
   write(editFile(),new JSONObject().put("updatedAt",pending.revision()).put("title",pending.title()).toString());
   failedCheckpoints.remove(editKey());
   return true;
  }catch(IOException|JSONException e){failedCheckpoints.put(editKey(),pending);return false;}
 }
 private AtomicFile file(String namespace,String key){
  try{
   byte[] digest=MessageDigest.getInstance("SHA-256").digest(key.getBytes(StandardCharsets.UTF_8));
   // Hex encoding is kept local because not all supported Android APIs ship java.util.HexFormat.
   char[] chars="0123456789abcdef".toCharArray();
   StringBuilder name=new StringBuilder(namespace).append('-');
   for(byte b:digest)name.append(chars[(b&0xff)>>>4]).append(chars[b&15]);
   return new AtomicFile(new File(a.getNoBackupFilesDir(),name.toString()));
  }catch(java.security.NoSuchAlgorithmException e){throw new IllegalStateException(e);}
 }
 private static String read(AtomicFile f)throws IOException{
  try(var in=f.openRead()){
   byte[] bytes=in.readNBytes(4097);
   if(bytes.length>4096)throw new IOException("Local trip record too large");
   return new String(bytes,StandardCharsets.UTF_8);
  }catch(FileNotFoundException e){if(f.getBaseFile().exists())throw e;return null;}
 }
 private static void write(AtomicFile f,String value)throws IOException{
  FileOutputStream out=f.startWrite();
  try{out.write(value.getBytes(StandardCharsets.UTF_8));f.finishWrite(out);}
  catch(IOException|RuntimeException e){f.failWrite(out);throw e;}
 }
}
