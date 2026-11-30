package com.morrovia.android;
import java.net.*;import java.nio.charset.StandardCharsets;import java.io.*;
import java.net.http.*;import java.time.Duration;import java.util.*;
/**
 * Test-only process. Redirect ONLY the expected origin to a loopback fixture exercising the
 * real Better Auth and trip route handlers. No device/browser auth is simulated in the app.
 * The test harness submits the web consent form and provides only the HTTPS return URI;
 * this Java process generates its own verifier and exchanges its own code for a device session.
 */
final class NativeOwnerJourney{
 /** Host-JVM-only adapter: OpenJDK's URLConnection doesn't include PATCH; Android's does.
  * Transport remains a real HTTP PATCH against the isolated loopback fixture. */
 private static final class LoopbackPatch extends HttpURLConnection{
  private final ByteArrayOutputStream data=new ByteArrayOutputStream();
  private HttpResponse<byte[]> reply;
  LoopbackPatch(URL url){super(url);}
  @Override public void setRequestMethod(String method)throws ProtocolException{
   if(!method.equals("PATCH"))throw new ProtocolException("Expected native PATCH");
   this.method=method;
  }
  @Override public OutputStream getOutputStream(){return data;}
  @Override public void connect()throws IOException{
   if(reply!=null)return;
   if(!"PATCH".equals(method))throw new ProtocolException("Expected native PATCH");
   try{
    var request=HttpRequest.newBuilder(url.toURI()).timeout(Duration.ofSeconds(10));
    getRequestProperties().forEach((key,values)->values.forEach(value->request.header(key,value)));
    var client=HttpClient.newBuilder().proxy(ProxySelector.of(null)).followRedirects(HttpClient.Redirect.NEVER).build();
    reply=client.send(request.method("PATCH",HttpRequest.BodyPublishers.ofByteArray(data.toByteArray())).build(),HttpResponse.BodyHandlers.ofByteArray());
   }catch(URISyntaxException e){throw new IOException(e);}catch(InterruptedException e){Thread.currentThread().interrupt();throw new IOException(e);}
  }
  @Override public int getResponseCode()throws IOException{connect();return reply.statusCode();}
  @Override public InputStream getInputStream()throws IOException{connect();return new ByteArrayInputStream(reply.body());}
  @Override public InputStream getErrorStream(){return reply==null?null:new ByteArrayInputStream(reply.body());}
  @Override public Map<String,List<String>> getHeaderFields(){return reply==null?Collections.emptyMap():reply.headers().map();}
  @Override public void disconnect(){}
  @Override public boolean usingProxy(){return false;}
 }
 static String read(BufferedReader in)throws IOException{String s=in.readLine();if(s==null||s.isEmpty())throw new IOException("Missing QA input");return s;}
 static MorroviaApi.Session obtain(MorroviaApi api,URI service,BufferedReader in)throws Exception{
  var pending=BrowserGrant.Pending.create(System.currentTimeMillis());
  System.out.println("AUTHORIZE "+pending.authorizationUrl());System.out.flush();
  var proof=pending.accept(read(in),System.currentTimeMillis());
  var grant=api.exchange(proof.code(),proof.state(),proof.verifier());
  if(grant.status()!=200)throw new AssertionError("Native browser grant exchange "+grant.status());
  var owner=read(in); // Independently known synthetic fixture identity; no browser/session credential.
  if(!grant.body().equals("{\"ownerId\":\""+owner+"\"}"))throw new AssertionError("Different signed-in owner");
  var result=MorroviaApi.Session.fromServerCookie(service,grant.setCookie(),owner);
  var verified=api.getSession(result);if(verified.status()!=200||!verified.body().contains("\"userId\":\""+owner+"\""))throw new AssertionError("Authoritative session failed");
  return result;
 }
 public static void main(String[]args)throws Exception{
  int port=Integer.parseInt(args[0]);if(port<1||port>65535)throw new IllegalArgumentException("Invalid test port");
  URI stage=URI.create("https://staging.morrovia.com");
  URL.setURLStreamHandlerFactory(protocol->!"https".equals(protocol)?null:new URLStreamHandler(){
   protected URLConnection openConnection(URL original)throws IOException{
    if(!"staging.morrovia.com".equals(original.getHost())||original.getPort()!=-1||original.getUserInfo()!=null||original.getRef()!=null)throw new IOException("Test only allows expected service origin");
    var loop=new URL("http","127.0.0.1",port,original.getFile());
    if(original.getPath().matches("/api/mobile/v1/trips/[A-Za-z0-9_-]{1,100}/personal-plans/[0-9a-f-]{36}"))return new LoopbackPatch(loop);
    return loop.openConnection(Proxy.NO_PROXY);
   }
  });
  var in=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.UTF_8));
  MorroviaApi api=new MorroviaApi(stage);String id=read(in),build=read(in);
  var guestSearch=api.searchPlaces("Tokyo");
  if(guestSearch.status()!=200||!guestSearch.body().contains("\"name\":\"Tokyo\""))throw new AssertionError("Native anonymous search should use the same stage origin");
  var draft=api.createDraft(build);if(draft.status()!=200)throw new AssertionError("Native draft: "+draft.status());
  // Decode the real document in the QA parent (same envelope contract as PlannerActivity),
  // preserving all unknown fields. Never echo a session or fixture identity.
  System.out.println("DRAFT "+draft.body());System.out.flush();String document=read(in);
  var a=obtain(api,stage,in);var b=obtain(api,stage,in);
  var save=api.promoteTrip(a,id,document);if(save.status()!=201)throw new AssertionError("Native promotion: "+save.status());
  var retry=api.promoteTrip(a,id,document);if(retry.status()!=200)throw new AssertionError("Native retry");
  var open=api.openTrip(a,id);if(open.status()!=200)throw new AssertionError("Native reopen");
  if(api.openTrip(b,id).status()!=404)throw new AssertionError("Other owner must not see the trip");
  var overview=api.openOverview(a,id);
  if(overview.status()!=200||api.openOverview(b,id).status()!=404)throw new AssertionError("Saved Overview must be owner-only");
  System.out.println("OVERVIEW "+overview.body());System.out.flush();
  var transport=api.openTransport(a,id);
  if(transport.status()!=200)throw new AssertionError("Native Transport must use actual owner data: "+transport.status());
  if(api.openTransport(b,id).status()!=404)throw new AssertionError("Other owner must not see Transport");
  System.out.println("TRANSPORT "+transport.body());System.out.flush();
  var map=api.openRouteMap(a,id);
  if(map.status()!=200||api.openRouteMap(b,id).status()!=404)throw new AssertionError("Saved Route Map must be owner-only: "+map.status());
  System.out.println("ROUTE_MAP "+map.body());System.out.flush();
  if(api.listTrips(a).status()!=200)throw new AssertionError("Native list");
  System.out.println("OPEN "+open.body());System.out.flush();String edit=read(in);
  if(api.updateTrip(a,id,edit).status()!=200)throw new AssertionError("Native edit");
  if(api.updateTrip(a,id,edit).status()!=409)throw new AssertionError("Native stale-write rejection");
  System.out.println("EDITED "+api.openTrip(a,id).body());System.out.flush();
  var stays=api.openStays(a,id);
  if(stays.status()!=200||api.openStays(b,id).status()!=404)throw new AssertionError("Saved Stays must be owner-only: "+stays.status());
  System.out.println("STAYS "+stays.body());System.out.flush();
  String plan=read(in),different=read(in),stale=read(in);
  if(api.createPersonalPlan(b,id,plan).status()!=404)throw new AssertionError("Other device owner cannot add a plan");
  try{
   api.createPersonalPlan(a,id,plan);
   throw new AssertionError("The fixture must drop the first accepted reply");
  }catch(IOException dropped){/* The original command ID and exact payload must survive. */}
  var savedPlan=api.createPersonalPlan(a,id,plan);
  if(savedPlan.status()!=200)throw new AssertionError("Lost accepted reply must be recoverable by exact command retry: "+savedPlan.status());
  System.out.println("PLANNED "+savedPlan.body());System.out.flush();
  if(api.createPersonalPlan(a,id,different).status()!=409||api.createPersonalPlan(a,id,stale).status()!=409)
   throw new AssertionError("Changed-ID and stale revisions must fail closed");
  String planId=read(in),patch=read(in),reuse=read(in),stalePatch=read(in);
  if(api.editPersonalPlan(b,id,planId,patch).status()!=404)throw new AssertionError("Other owner must not edit this plan");
  try{
   api.editPersonalPlan(a,id,planId,patch);
   throw new AssertionError("The fixture must drop the accepted edit reply");
  }catch(IOException dropped){/* Retry identical authenticated PATCH. */}
  var editedPlan=api.editPersonalPlan(a,id,planId,patch);
  if(editedPlan.status()!=200)throw new AssertionError("Lost edit reply must be recoverable by exact replay: "+editedPlan.status());
  System.out.println("PERSONAL_EDIT "+editedPlan.body());System.out.flush();
  if(api.editPersonalPlan(a,id,planId,reuse).status()!=409||api.editPersonalPlan(a,id,planId,stalePatch).status()!=409)
   throw new AssertionError("Reused and stale edits must fail closed");
  System.out.println("FINAL "+api.openTrip(a,id).body());System.out.flush();
  String activityTarget=read(in);
  var activities=api.activities(a,id,activityTarget);
  if(activities.status()!=200||api.activities(b,id,activityTarget).status()!=404)throw new AssertionError("Owned Activities inventory: "+activities.status());
  System.out.println("ACTIVITIES "+activities.body());System.out.flush();
  String day=read(in),choice=read(in),reuseChoice=read(in),staleChoice=read(in);
  if(api.addActivity(b,id,day,choice).status()!=404)throw new AssertionError("Other owner cannot add this activity");
  try{api.addActivity(a,id,day,choice);throw new AssertionError("Test must drop the first accepted activity reply");}
  catch(IOException dropped){/* Original command retained. */}
  var activity=api.addActivity(a,id,day,choice);
  if(activity.status()!=200)throw new AssertionError("Activity placement must acknowledge exact retry: "+activity.status());
  System.out.println("ACTIVITY_ADD "+activity.body());System.out.flush();
  if(api.addActivity(a,id,day,reuseChoice).status()!=409||api.addActivity(a,id,day,staleChoice).status()!=409)
   throw new AssertionError("Activity reuse or stale revision must fail closed");
  System.out.println("ACTIVITY_FINAL "+api.openTrip(a,id).body());System.out.flush();
  String stayScope=read(in);
  var mapped=api.stayChoices(a,id,stayScope);
  if(mapped.status()!=200||api.stayChoices(b,id,stayScope).status()!=404)throw new AssertionError("Owned mapped stay candidates: "+mapped.status());
  System.out.println("STAY_CHOICES "+mapped.body());System.out.flush();
  String stay=read(in),changedParty=read(in),staleStay=read(in);
  if(api.planStay(b,id,stay).status()!=404)throw new AssertionError("A stay cannot be planned on another owner’s trip");
  try{api.planStay(a,id,stay);throw new AssertionError("Fixture must lose the committed stay reply");}
  catch(IOException dropped){/* Keep the exact scoped request. */}
  var plannedStay=api.planStay(a,id,stay);
  if(plannedStay.status()!=200)throw new AssertionError("Planned Stay must acknowledge the exact existing receipt: "+plannedStay.status());
  System.out.println("STAY_PLAN "+plannedStay.body());System.out.flush();
  if(api.planStay(a,id,changedParty).status()!=409||api.planStay(a,id,staleStay).status()!=409)
   throw new AssertionError("Reused party and stale revision must fail closed");
  System.out.println("STAY_FINAL "+api.openTrip(a,id).body());System.out.flush();
  var markMap=api.openRouteMap(a,id);
  if(markMap.status()!=200)throw new AssertionError("Map should show the same exact transport mark target");
  System.out.println("MARK_MAP "+markMap.body());System.out.flush();
  String mark=read(in),differentMark=read(in),staleMark=read(in);
  if(api.markTransport(b,id,mark).status()!=404)throw new AssertionError("Other owner cannot mark this connection");
  try{api.markTransport(a,id,mark);throw new AssertionError("Fixture must drop the committed booking-mark reply");}
  catch(IOException dropped){/* Retry the original private mark. */}
  var marked=api.markTransport(a,id,mark);
  if(marked.status()!=200)throw new AssertionError("Booking mark must return the exact saved receipt: "+marked.status());
  System.out.println("MARK_ACK "+marked.body());System.out.flush();
  if(api.markTransport(a,id,differentMark).status()!=409||api.markTransport(a,id,staleMark).status()!=409)
   throw new AssertionError("Reused scope and stale revision must fail closed");
  System.out.println("MARK_FINAL "+api.openTransport(a,id).body());System.out.flush();
  System.out.println("MARK_REOPEN_MAP "+api.openRouteMap(a,id).body());System.out.flush();
  if(api.signOut(a).status()!=200||api.activities(a,id,activityTarget).status()!=401||api.addActivity(a,id,day,choice).status()!=401)throw new AssertionError("Device sign-out did not revoke activities");
  if(api.markTransport(a,id,mark).status()!=401)throw new AssertionError("Device sign-out did not revoke transport writes");
  if(api.stayChoices(a,id,stayScope).status()!=401||api.planStay(a,id,stay).status()!=401)throw new AssertionError("Device sign-out did not revoke mapped Stays");
  if(api.openTrip(a,id).status()!=401||api.openTransport(a,id).status()!=401||api.openRouteMap(a,id).status()!=401||api.openStays(a,id).status()!=401||api.openOverview(a,id).status()!=401||api.createPersonalPlan(a,id,plan).status()!=401||api.editPersonalPlan(a,id,planId,patch).status()!=401)throw new AssertionError("Device sign-out did not revoke");
 }
}
