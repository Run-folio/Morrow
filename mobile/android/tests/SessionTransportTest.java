package com.morrovia.android;
import java.net.URI;
public final class SessionTransportTest {
 static final URI STAGE=URI.create("https://staging.morrovia.com"), LIVE=URI.create("https://morrovia.com");
 static void fails(Runnable fn){try{fn.run();throw new AssertionError("must reject");}catch(IllegalArgumentException expected){}}
 public static void main(String[] args){
  String fixture="__Secure-better-auth.session_token=fixture.opaque-signature";
  var s=MorroviaApi.Session.fromServerCookie(STAGE,fixture+"; Path=/; HttpOnly; Secure; SameSite=Lax","owner-a");
  if(!s.cookieFor(STAGE).equals(fixture)||!s.ownerId().equals("owner-a"))throw new AssertionError("must use only the cookie pair, not Set-Cookie attributes");
  fails(()->s.cookieFor(LIVE));
  fails(()->MorroviaApi.Session.fromServerCookie(STAGE,fixture+"; Path=/; Secure","a"));
  fails(()->MorroviaApi.Session.fromServerCookie(STAGE,fixture+"; Path=/; HttpOnly","a"));
  fails(()->MorroviaApi.Session.fromServerCookie(STAGE,fixture+"; Domain=morrovia.com; Path=/; HttpOnly; Secure","a"));
  fails(()->MorroviaApi.Session.fromServerCookie(STAGE,"__Secure-better-auth.session_token=; Path=/; HttpOnly; Secure","a"));
  fails(()->MorroviaApi.Session.fromServerCookie(STAGE,fixture+"; Path=/; HttpOnly; Secure","a\rb"));
  fails(()->MorroviaApi.Session.fromServerCookie(URI.create("https://outside.invalid"),fixture+"; Path=/; HttpOnly; Secure","a"));
  fails(()->new MorroviaApi(LIVE));
  fails(()->new MorroviaApi(URI.create("https://www.morrovia.com")));
  fails(()->new MorroviaApi(STAGE.resolve("/")));
  if(s.toString().contains("opaque-signature"))throw new AssertionError("session must not expose its cookie in logs");
  System.out.println("12 native staging origin and session transport checks passed.");
 }
}
