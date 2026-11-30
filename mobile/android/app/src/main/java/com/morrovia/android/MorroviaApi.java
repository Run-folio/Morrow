package com.morrovia.android;
import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;

/** Transport for the canonical Morrovia APIs. The app's auth flow supplies a origin-bound Better Auth cookie issued to the native client. */
final class MorroviaApi {
 record Reply(int status,String body){boolean successful(){return status>=200&&status<300;} @Override public String toString(){return "Morrovia reply ("+status+")";}}
 // Never extract the browser's cookie or send an unrecognised Bearer token.
 // Accept only a new, first-party session cookie received on the app's own HTTPS exchange.
 static final class Session {
  private final String host,cookie,ownerId;
  private Session(String host,String cookie,String ownerId){this.host=host;this.cookie=cookie;this.ownerId=ownerId;}
  static Session fromServerCookie(URI origin,String setCookie,String owner){
   validateOrigin(origin);
   if(setCookie==null||setCookie.length()>4096||setCookie.chars().anyMatch(c->c<32||c==127)||
       owner==null||!owner.matches("[A-Za-z0-9_-]{1,128}"))throw new IllegalArgumentException("Invalid session");
   String[] fields=setCookie.split(";"); String pair=fields[0].trim();
   if(!pair.matches("__Secure-better-auth[.]session_token=[A-Za-z0-9%._~+/=-]+"))throw new IllegalArgumentException("Not a session cookie");
   boolean secure=false,httpOnly=false,root=false;
   for(int i=1;i<fields.length;i++){String attr=fields[i].trim().toLowerCase(java.util.Locale.ROOT);
    if(attr.equals("secure"))secure=true;
    if(attr.equals("httponly"))httpOnly=true;
    if(attr.equals("path=/"))root=true;
    if(attr.startsWith("domain=")||attr.startsWith("path=")&&!attr.equals("path=/"))throw new IllegalArgumentException("Unexpected cookie scope");
   }
   if(!secure||!httpOnly||!root)throw new IllegalArgumentException("Invalid session cookie flags");
   return new Session(origin.getHost(),pair,owner);
  }
  String ownerId(){return ownerId;}
  String cookieFor(URI service){validateOrigin(service);if(!host.equals(service.getHost()))throw new IllegalArgumentException("Different service");return cookie;}
  @Override public String toString(){return "Morrovia session (private)";}
 }
 private static final String QA_ORIGIN="https://staging.morrovia.com";
 private final URI service;
 MorroviaApi(URI service){validateOrigin(service);this.service=service;}
 private static void validateOrigin(URI service){
  // This candidate has one first-party QA origin, including anonymous autocomplete.
  if(service==null||!QA_ORIGIN.equals(service.toString()))
      throw new IllegalArgumentException("Unsupported Morrovia service");
 }
 Reply searchPlaces(String place)throws IOException{return call("GET",ApiContract.placeSearch(place),null,null);}
 Reply createDraft(String builderInput)throws IOException{return call("POST",ApiContract.tripDraft(),builderInput,null);}
 Reply listTrips(Session auth)throws IOException{return call("GET",ApiContract.trips(),null,require(auth));}
 Reply openTrip(Session auth,String tripId)throws IOException{return call("GET",ApiContract.trip(tripId),null,require(auth));}
 Reply openOverview(Session auth,String tripId)throws IOException{
  stagingOnly();return call("GET",ApiContract.tripOverview(tripId),null,require(auth));
 }
 Reply openTransport(Session auth,String tripId)throws IOException{
  stagingOnly();return call("GET",ApiContract.tripTransport(tripId),null,require(auth));
 }
 Reply markTransport(Session auth,String tripId,String command)throws IOException{
  stagingOnly();return call("POST",ApiContract.markTransport(tripId),command,require(auth));
 }
 Reply openRouteMap(Session auth,String tripId)throws IOException{
  stagingOnly();return call("GET",ApiContract.tripRouteMap(tripId),null,require(auth));
 }
 Reply openStays(Session auth,String tripId)throws IOException{
  stagingOnly();return call("GET",ApiContract.tripStays(tripId),null,require(auth));
 }
 Reply stayChoices(Session auth,String tripId,String body)throws IOException{stagingOnly();return call("POST",ApiContract.stayChoices(tripId),body,require(auth));}
 Reply planStay(Session auth,String tripId,String body)throws IOException{stagingOnly();return call("POST",ApiContract.planStay(tripId),body,require(auth));}
 Reply promoteTrip(Session auth,String tripId,String canonicalJson)throws IOException{return call("POST",ApiContract.promote(tripId),canonicalJson,require(auth));}
 Reply createPersonalPlan(Session auth,String tripId,String canonicalJson)throws IOException{stagingOnly();return call("POST",ApiContract.personalPlans(tripId),canonicalJson,require(auth));}
 Reply editPersonalPlan(Session auth,String tripId,String planId,String canonicalJson)throws IOException{stagingOnly();return call("PATCH",ApiContract.personalPlan(tripId,planId),canonicalJson,require(auth));}
 Reply updateTrip(Session auth,String tripId,String canonicalJson)throws IOException{return call("PUT",ApiContract.trip(tripId),canonicalJson,require(auth));}
 Reply activities(Session auth,String tripId,String dayInput)throws IOException{stagingOnly();return call("POST",ApiContract.activityInventory(tripId),dayInput,require(auth));}
 Reply addActivity(Session auth,String tripId,String dayId,String exactCommand)throws IOException{stagingOnly();return call("POST",ApiContract.addActivity(tripId,dayId),exactCommand,require(auth));}
 // Do not mix an installed process-wide cookie jar with an isolated device session.
 private void stagingOnly(){if(!QA_ORIGIN.equals(service.toString()))throw new IllegalArgumentException("Wrong authentication service");}
 record Exchange(int status,String body,String setCookie){
  @Override public String toString(){return "Morrovia exchange ("+status+")";}
 }
 Exchange exchange(String code,String state,String verifier)throws IOException{
  stagingOnly();
  for(String t:new String[]{code,state,verifier})if(t==null||!t.matches("[A-Za-z0-9_-]{43}"))throw new IllegalArgumentException("Invalid grant");
  return send("POST","/api/auth/android/exchange","{\"code\":\""+code+"\",\"state\":\""+state+"\",\"code_verifier\":\""+verifier+"\"}",null,true);
 }
 Reply getSession(Session auth)throws IOException{stagingOnly();return call("GET","/api/auth/get-session",null,require(auth));}
 Reply signOut(Session auth)throws IOException{stagingOnly();return call("POST","/api/auth/sign-out","{}",require(auth));}
 private Session require(Session s){if(s==null)throw new IllegalStateException("Sign in is required");return s;}
 private Reply call(String method,String path,String json,Session auth)throws IOException{
  var r=send(method,path,json,auth,false);return new Reply(r.status(),r.body());
 }
 private Exchange send(String method,String path,String json,Session auth,boolean exchanging)throws IOException{
  if((auth!=null||exchanging)&&CookieHandler.getDefault()!=null)throw new IOException("Session transport is not isolated");
  HttpURLConnection conn=(HttpURLConnection)service.resolve(path).toURL().openConnection();
  conn.setInstanceFollowRedirects(false);conn.setUseCaches(false);
  if(!method.equals("GET"))conn.setRequestProperty("Origin",service.toString());
  conn.setRequestMethod(method);conn.setConnectTimeout(8000);conn.setReadTimeout(20000);
  conn.setRequestProperty("Accept","application/json");
  if(auth!=null){
   conn.setRequestProperty("Cookie",auth.cookieFor(service));
   if(ApiContract.usesExpectedOwner(method,path))conn.setRequestProperty("x-morrovia-expected-owner",auth.ownerId());
  }
  try{
   if(json!=null){byte[] bytes=json.getBytes(StandardCharsets.UTF_8);conn.setDoOutput(true);conn.setRequestProperty("Content-Type","application/json; charset=utf-8");conn.setFixedLengthStreamingMode(bytes.length);try(OutputStream out=conn.getOutputStream()){out.write(bytes);}}
   int code=conn.getResponseCode();
   if(code>=300&&code<400)throw new IOException("Unexpected service redirect");
   String issued=null;
   if(exchanging&&code==200){
    for(var entry:conn.getHeaderFields().entrySet()){
     if(!"Set-Cookie".equalsIgnoreCase(entry.getKey())||entry.getValue()==null)continue;
     for(String cookie:entry.getValue())if(cookie!=null&&cookie.startsWith("__Secure-better-auth.session_token=")){
      if(issued!=null)throw new IOException("Ambiguous session cookie");issued=cookie;
     }
    }
    if(issued==null)throw new IOException("Missing device session");
   }
   InputStream stream=code>=400?conn.getErrorStream():conn.getInputStream();
   if(stream==null)return new Exchange(code,"",issued);
   try(stream){byte[] body=stream.readNBytes(4_000_001);if(body.length>4_000_000)throw new IOException("Unexpected response size");return new Exchange(code,new String(body,StandardCharsets.UTF_8),issued);}
  }finally{conn.disconnect();}
 }
}
