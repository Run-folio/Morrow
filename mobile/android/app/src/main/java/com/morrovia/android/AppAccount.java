package com.morrovia.android;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.verify.domain.DomainVerificationManager;
import android.content.pm.verify.domain.DomainVerificationUserState;
import android.net.Uri;
import org.json.JSONObject;
import java.time.Instant;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Main-thread lifecycle; process-wide FIFO ensures an old Activity cannot race the device account file. */
final class AppAccount {
 enum Mode { CHECKING,GUEST,BROWSER,VERIFIED,UNVERIFIED,RECHECK,REVOKE }
 private static final ExecutorService QUEUE=Executors.newSingleThreadExecutor();
 private final PlannerActivity a;
 private final MorroviaApi api;
 private final AuthVault vault;
 private volatile long generation;
 private boolean foreground;
 private volatile MorroviaApi.Session verified;
 // When offline this slot may revoke a previously issued session, never read or mutate trips.
 private MorroviaApi.Session revokeCandidate;
 private Mode mode=Mode.CHECKING;
 private String note="",accountLabel="",incoming;
 AppAccount(PlannerActivity a,MorroviaApi api){this.a=a;this.api=api;vault=new AuthVault(a);}
 MorroviaApi.Session session(){return verified;}
 boolean hasLocalRecord(){return vault.hasLocalRecord();}
 Mode mode(){return mode;}
 String note(){return note;}
 String label(){return accountLabel;}
 private record Result(Mode mode,MorroviaApi.Session session,String label,String note,String returnTrip,long revision){
  static Result simple(Mode m,String n){return new Result(m,null,"",n,"",-1);}
  @Override public String toString(){return "Account state: "+mode;}
 }
 void intent(Intent intent){
  if(intent==null||!Intent.ACTION_VIEW.equals(intent.getAction()))return;
  String raw=intent.getDataString();a.setIntent(new Intent(a,PlannerActivity.class).setAction(Intent.ACTION_MAIN));
  if(raw==null||raw.length()>220||!raw.startsWith(BrowserGrant.CALLBACK+"#")||
     (intent.getFlags()&Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY)!=0)return;
  incoming=raw;if(foreground)refresh();
 }
 void resume(){foreground=true;refresh();}
 void pause(){foreground=false;++generation;verified=null;revokeCandidate=null;accountLabel="";mode=Mode.CHECKING;note="";a.accountLocked();}
 private long lock(){
  long g=++generation;verified=null;revokeCandidate=null;accountLabel="";mode=Mode.CHECKING;note="";a.accountLocked();return g;
 }
 private void post(long gen,Result r){
  a.runOnUiThread(()->{
   if(!foreground||a.isDestroyed()||generation!=gen)return;
   mode=r.mode();verified=mode==Mode.VERIFIED?r.session():null;revokeCandidate=r.session();note=r.note();accountLabel=r.label();
   a.accountChanged(r.returnTrip(),r.revision());
  });
 }
 private boolean domainVerified(){
  try{
   DomainVerificationManager manager=a.getSystemService(DomainVerificationManager.class);
   var state=manager==null?null:manager.getDomainVerificationUserState(a.getPackageName());
   return state!=null&&state.isLinkHandlingAllowed()&&Integer.valueOf(DomainVerificationUserState.DOMAIN_STATE_VERIFIED)
      .equals(state.getHostToStateMap().get("staging.morrovia.com"));
  }catch(PackageManager.NameNotFoundException|RuntimeException ignored){return false;}
 }
 private Intent browser(String url){
  // Explicit package from the default all-web HTTPS handler, not an app claiming this authorize path.
  var pm=a.getPackageManager();
  var probe=new Intent(Intent.ACTION_VIEW,Uri.parse("https://browser.invalid/")).addCategory(Intent.CATEGORY_BROWSABLE);
  var browser=pm.resolveActivity(probe,PackageManager.MATCH_DEFAULT_ONLY|PackageManager.GET_RESOLVED_FILTER);
  if(browser==null||browser.activityInfo==null||!browser.activityInfo.exported||
     a.getPackageName().equals(browser.activityInfo.packageName))return null;
  boolean allWeb=false;
  for(var match:pm.queryIntentActivities(probe,PackageManager.MATCH_DEFAULT_ONLY|PackageManager.GET_RESOLVED_FILTER)){
   if(match.activityInfo!=null&&browser.activityInfo.packageName.equals(match.activityInfo.packageName)&&
       browser.activityInfo.name.equals(match.activityInfo.name)&&match.filter!=null&&match.filter.hasDataScheme("https")&&
       match.filter.countDataAuthorities()==0&&match.filter.countDataPaths()==0){allWeb=true;break;}
  }
  if(!allWeb)return null;
  return new Intent(Intent.ACTION_VIEW,Uri.parse(url)).addCategory(Intent.CATEGORY_BROWSABLE)
    .setPackage(browser.activityInfo.packageName);
 }
 void begin(String trip,long revision){
  if(!foreground||mode!=Mode.GUEST)return;
  if(!domainVerified()){note="Sign-in isn’t available until this staging build’s link is verified.";a.accountChanged("",-1);return;}
  var pending=BrowserGrant.Pending.create(System.currentTimeMillis());Intent launch=browser(pending.authorizationUrl());
  if(launch==null){note="Choose a default browser in Android settings to sign in.";a.accountChanged("",-1);return;}
  long g=lock();
  QUEUE.execute(()->{
   try{
    var old=vault.load();
    if(old.phase()!=AuthVault.Phase.EMPTY){post(g,Result.simple(Mode.RECHECK,"Check the current sign-in before starting again."));return;}
    vault.store(AuthVault.State.pending(pending,trip,revision));
    a.runOnUiThread(()->{
     if(!foreground||generation!=g||a.isDestroyed())return;
     mode=Mode.BROWSER;note="Finish signing in in your browser.";a.accountChanged("",-1);
     try{a.startActivity(launch);}catch(RuntimeException ignored){cancel();}
    });
   }catch(Exception ignored){post(g,Result.simple(Mode.RECHECK,"Couldn’t start sign-in securely."));}
  });
 }
 void cancel(){
  if(!foreground||mode!=Mode.BROWSER)return;
  long g=lock();QUEUE.execute(()->{
   try{if(vault.load().phase()==AuthVault.Phase.PENDING)vault.store(AuthVault.State.empty());
    post(g,inspect(null));}catch(Exception e){post(g,Result.simple(Mode.RECHECK,"Couldn’t check sign-in."));}
  });
 }
 void refresh(){
  if(!foreground)return;
  long g=lock();String link=incoming;incoming=null;
  QUEUE.execute(()->{try{post(g,inspect(link));}
   catch(Exception ignored){post(g,Result.simple(Mode.RECHECK,"Couldn’t verify your account. Your draft is still here."));}
  });
 }
 private Result inspect(String link)throws Exception{
  var state=vault.load();
  if(state.phase()==AuthVault.Phase.REVOKING)return revoke(state.session());
  if(state.phase()==AuthVault.Phase.SESSION)return validate(state.session(),"",-1);
  if(state.phase()==AuthVault.Phase.EMPTY)return Result.simple(Mode.GUEST,link==null?"":"That sign-in return is no longer active.");
  if(!state.pending().fresh(System.currentTimeMillis())){
   vault.store(AuthVault.State.empty());return Result.simple(Mode.GUEST,"Sign-in expired. Start again.");
  }
  if(link==null)return Result.simple(Mode.BROWSER,"Finish in your browser or cancel sign-in.");
  if(!domainVerified())return Result.simple(Mode.BROWSER,"Android hasn’t verified this sign-in link.");
  final BrowserGrant.Handoff h;
  try{h=state.pending().accept(link,System.currentTimeMillis());}
  catch(IllegalArgumentException ignored){return Result.simple(Mode.BROWSER,"That return doesn’t match the sign-in you started.");}
  // Consume the local proof before network I/O. Never exchange a delivered link twice, including after restart.
  vault.store(AuthVault.State.empty());
  var exchange=api.exchange(h.code(),h.state(),h.verifier());
  if(exchange.status()!=200)return Result.simple(Mode.GUEST,"Sign-in wasn’t completed. Start again.");
  Object id=new JSONObject(exchange.body()).opt("ownerId");
  if(!(id instanceof String owner))return Result.simple(Mode.GUEST,"Couldn’t verify this account.");
  var candidate=MorroviaApi.Session.fromServerCookie(AuthVault.STAGE,exchange.setCookie(),owner);
  // Persist as untrusted until a foreground get-session matches. Every resume validates again.
  try{vault.store(AuthVault.State.session(candidate,false));}catch(Exception e){try{api.signOut(candidate);}catch(Exception ignored){}throw e;}
  return validate(candidate,state.returnId(),state.returnRev());
 }
 private Result validate(MorroviaApi.Session s,String trip,long rev)throws Exception{
  Result offline=new Result(Mode.UNVERIFIED,s,"","Couldn’t verify your account. Your draft is still here.","",-1);
  final MorroviaApi.Reply reply;
  try{reply=api.getSession(s);}catch(java.io.IOException ex){return offline;}
  if(reply.status()==401||reply.status()==200&&reply.body().trim().equals("null")){
   vault.store(AuthVault.State.empty());return Result.simple(Mode.GUEST,"Your session ended. Sign in again.");
  }
  if(reply.status()!=200)return offline;
  var body=new JSONObject(reply.body());var user=body.getJSONObject("user");var session=body.getJSONObject("session");
  if(!s.ownerId().equals(user.opt("id"))||!s.ownerId().equals(session.opt("userId"))||
      !Instant.parse(session.getString("expiresAt")).isAfter(Instant.now())){
   vault.store(AuthVault.State.session(s,true));return revoke(s);
  }
  String label=user.optString("email","");if(label.length()>254||label.chars().anyMatch(c->c<32||c==127))label="";
  return new Result(Mode.VERIFIED,s,label,"",trip,rev);
 }
 void signOut(){
  if(!foreground||(mode!=Mode.VERIFIED&&mode!=Mode.UNVERIFIED)||revokeCandidate==null)return;
  var s=revokeCandidate;long g=lock();QUEUE.execute(()->{
   try{
    var current=vault.load();
    if(current.phase()!=AuthVault.Phase.SESSION||!current.session().cookieFor(AuthVault.STAGE).equals(s.cookieFor(AuthVault.STAGE))){
     post(g,Result.simple(Mode.RECHECK,"Your account changed. Check sign-in again."));return;
    }
    vault.store(AuthVault.State.session(s,true));post(g,revoke(s));
   }catch(Exception e){post(g,Result.simple(Mode.RECHECK,"Sign-out wasn’t confirmed. Check the account again."));}
  });
 }
 private Result revoke(MorroviaApi.Session s){
  try{
   var reply=api.signOut(s);
   if(reply.status()==401||reply.status()==200&&Boolean.TRUE.equals(new JSONObject(reply.body()).opt("success"))){
    vault.store(AuthVault.State.empty());return Result.simple(Mode.GUEST,"Signed out.");
   }
  }catch(Exception ignored){}
  return Result.simple(Mode.REVOKE,"Sign-out is pending. Reconnect to finish.");
 }
}
