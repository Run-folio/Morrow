package com.morrovia.android;

import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import java.util.Arrays;

/** Host-JVM format checks use transient in-memory keys, not device Keystore or any real session. */
public final class AuthVaultTest {
 interface Op{void run()throws Exception;}
 static void check(boolean ok){if(!ok)throw new AssertionError();}
 static void rejects(Op op)throws Exception{
  try{op.run();throw new AssertionError("Expected damaged/wrong-key input to be rejected");}
  catch(java.security.GeneralSecurityException|java.io.IOException expected){}
 }
 public static void main(String[] args)throws Exception{
  var kg=KeyGenerator.getInstance("AES");kg.init(256);SecretKey key=kg.generateKey(),different=kg.generateKey();
  var p=BrowserGrant.Pending.create(88);var pending=AuthVault.State.pending(p,"trip-test",9);
  var sealed=AuthVault.seal(pending,key);
  var reopened=AuthVault.unseal(sealed,key);
  check(AuthVault.same(pending,reopened));check(!Arrays.equals(sealed,AuthVault.seal(pending,key)));
  var raw=new String(sealed,java.nio.charset.StandardCharsets.ISO_8859_1);check(!raw.contains(p.state())&&!raw.contains(p.verifier()));
  rejects(()->AuthVault.unseal(sealed,different));
  byte[] iv=sealed.clone();iv[3]^=2;rejects(()->AuthVault.unseal(iv,key));
  byte[] tag=sealed.clone();tag[tag.length-1]^=2;rejects(()->AuthVault.unseal(tag,key));
  rejects(()->AuthVault.unseal(Arrays.copyOf(sealed,25),key));
  var device=MorroviaApi.Session.fromServerCookie(AuthVault.STAGE,"__Secure-better-auth.session_token=ephemeral.fixture; Secure; HttpOnly; Path=/","fixture-owner");
  var live=AuthVault.State.session(device,false);var out=AuthVault.State.session(device,true);
  check(AuthVault.same(live,AuthVault.unseal(AuthVault.seal(live,key),key)));
  check(AuthVault.same(out,AuthVault.unseal(AuthVault.seal(out,key),key)));
  check(!AuthVault.same(out,live)&&AuthVault.same(AuthVault.State.empty(),AuthVault.unseal(AuthVault.seal(AuthVault.State.empty(),key),key)));
  System.out.println("PASS encrypted device account format: nonce, tamper/wrong-key rejection, private pending and revocation state round trips.");
 }
}
