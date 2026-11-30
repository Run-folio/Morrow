package com.morrovia.android;
import java.net.URI;
import java.util.*;
import java.nio.charset.StandardCharsets;

/** No network, provider, credentials or Android account required. */
public final class BrowserGrantTest {
 static void check(boolean x){if(!x)throw new AssertionError();}
 static void deny(Runnable r){try{r.run();throw new AssertionError("Expected rejection");}catch(IllegalArgumentException expected){}}
 public static void main(String[] args)throws Exception{
  long now=1_000_000L;var p=BrowserGrant.Pending.create(now);var other=BrowserGrant.Pending.create(now);
  String code=other.state();String base="https://staging.morrovia.com/mobile/android/complete";
  String fields="code="+code+"&state="+p.state();
  var h=p.accept(base+"#"+fields,now+1);check(h.code().equals(code)&&h.state().equals(p.state())&&h.verifier().equals(p.verifier()));
  check(!p.state().equals(other.state())&&!p.verifier().equals(other.verifier())&&!p.verifier().equals(p.state()));
  var computed=Base64.getUrlEncoder().withoutPadding().encodeToString(java.security.MessageDigest.getInstance("SHA-256").digest(p.verifier().getBytes(StandardCharsets.US_ASCII)));
  check(p.authorizationUrl().equals("https://staging.morrovia.com/journey/android/authorize?state="+p.state()+"&code_challenge="+computed+"&code_challenge_method=S256"));
  check(!p.toString().contains(p.verifier())&&!h.toString().contains(code));
  for(String candidate:new String[]{base+"?"+fields,base+"?x=1#"+fields,base+"/#"+fields,base.replace("staging.","")+"#"+fields,base.replace("https","http")+"#"+fields,
   base.replace("staging.","foo@staging.")+"#"+fields,base.replace(".com/",".com:443/")+"#"+fields,base.replace("mobile","%6dobile")+"#"+fields,
   base+"#"+fields+"&state="+p.state(),base+"#"+fields+"&access_token=x",base+"#"+fields.replace(code,"abc"),base+"#code="+code+"&state="+other.state(),
   base+"#"+fields.replace("code=","%63ode=")})deny(()->p.accept(candidate,now));
  deny(()->p.accept(base+"#"+fields,now+BrowserGrant.MAX_AGE_MS)); deny(()->p.accept(base+"#"+fields,now-1));
  System.out.println("PASS native browser authorization, S256, callback origin/path/field/state and expiry checks.");
 }
}
