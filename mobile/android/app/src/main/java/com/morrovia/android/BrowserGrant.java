package com.morrovia.android;

import java.security.*;
import java.util.Base64;
import java.nio.charset.StandardCharsets;

/** Public-client S256 handshake. Only the state and challenge are sent to the system browser. */
final class BrowserGrant {
 static final String ORIGIN="https://staging.morrovia.com";
 static final String CALLBACK=ORIGIN+"/mobile/android/complete";
 static final long MAX_AGE_MS=10*60*1000L;
 private static final SecureRandom RANDOM=new SecureRandom();
 static boolean token(String s){return s!=null&&s.matches("[A-Za-z0-9_-]{43}")&&Base64.getUrlEncoder().withoutPadding().encodeToString(Base64.getUrlDecoder().decode(s)).equals(s);}
 private static String random(){byte[] b=new byte[32];RANDOM.nextBytes(b);return Base64.getUrlEncoder().withoutPadding().encodeToString(b);}
 record Pending(String state,String verifier,long started) {
  Pending{if(!token(state)||!token(verifier)||state.equals(verifier)||started<0)throw new IllegalArgumentException("Invalid pending sign-in");}
  static Pending create(long now){return new Pending(random(),random(),now);}
  boolean fresh(long now){return now>=started&&now-started<MAX_AGE_MS;}
  String authorizationUrl(){
   try{String challenge=Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(StandardCharsets.US_ASCII)));
    return ORIGIN+"/journey/android/authorize?state="+state+"&code_challenge="+challenge+"&code_challenge_method=S256";
   }catch(NoSuchAlgorithmException impossible){throw new IllegalStateException(impossible);}
  }
  Handoff accept(String link,long now){
   // Compare raw ASCII, not a normalized/decoded URI (no alternate authority, port, query or escapes).
   if(!fresh(now)||link==null||link.length()>220||!link.startsWith(CALLBACK+"#"))throw new IllegalArgumentException("Invalid sign-in return");
   String[] pairs=link.substring(CALLBACK.length()+1).split("&",-1);
   if(pairs.length!=2)throw new IllegalArgumentException("Unexpected sign-in fields");
   String code=null,returnedState=null;
   for(String pair:pairs){if(pair.startsWith("code="))code=pair.substring(5);else if(pair.startsWith("state="))returnedState=pair.substring(6);}
   if(!token(code)||!token(returnedState)||!MessageDigest.isEqual(state.getBytes(StandardCharsets.US_ASCII),returnedState.getBytes(StandardCharsets.US_ASCII)))
    throw new IllegalArgumentException("Sign-in return does not match");
   return new Handoff(code,state,verifier);
  }
  @Override public String toString(){return "Pending sign-in (private)";}
 }
 record Handoff(String code,String state,String verifier){@Override public String toString(){return "Browser return (private)";}}
}
