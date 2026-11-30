package com.morrovia.android;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.*;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.Arrays;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;

/** One atomic, authenticated account slot, outside backups. The non-exportable AES key is owned by this app UID. */
final class AuthVault {
 static final URI STAGE=URI.create(BrowserGrant.ORIGIN);
 private static final String ALIAS="morrovia.android.staging.device.v1";
 private static final byte[] AAD=("v1:com.morrovia.android:"+BrowserGrant.ORIGIN).getBytes(StandardCharsets.UTF_8);
 enum Phase { EMPTY,PENDING,SESSION,REVOKING }
 record State(Phase phase,BrowserGrant.Pending pending,MorroviaApi.Session session,String returnId,long returnRev){
  static State empty(){return new State(Phase.EMPTY,null,null,"",-1);}
  static State pending(BrowserGrant.Pending p,String id,long revision){return new State(Phase.PENDING,p,null,id,revision);}
  static State session(MorroviaApi.Session s,boolean revoking){return new State(revoking?Phase.REVOKING:Phase.SESSION,null,s,"",-1);}
  @Override public String toString(){return "Device account: "+phase;}
 }
 private final AtomicFile file;
 AuthVault(Context c){file=new AtomicFile(new File(c.getNoBackupFilesDir(),"device-account.v1"));}
 boolean hasLocalRecord(){return file.getBaseFile().exists();}
 private SecretKey key(boolean create)throws GeneralSecurityException,IOException{
  var store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
  var existing=store.getKey(ALIAS,null);if(existing instanceof SecretKey s)return s;
  if(!create||store.containsAlias(ALIAS))throw new KeyStoreException("Device key unavailable");
  KeyGenerator generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
  generator.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
   .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
   .setRandomizedEncryptionRequired(true).build());
  return generator.generateKey();
 }
 State load()throws IOException,GeneralSecurityException{
  byte[] blob;
  try(var stream=file.openRead()){blob=stream.readNBytes(8193);}
  catch(FileNotFoundException e){if(file.getBaseFile().exists())throw e;return State.empty();}
  return unseal(blob,key(false));
 }
 static State unseal(byte[] blob,SecretKey key)throws IOException,GeneralSecurityException{
  if(blob.length<29||blob.length>8192||blob[0]!=1)throw new IOException("Unreadable account");
  Cipher c=Cipher.getInstance("AES/GCM/NoPadding");
  c.init(Cipher.DECRYPT_MODE,key,new GCMParameterSpec(128,Arrays.copyOfRange(blob,1,13)));c.updateAAD(AAD);
  byte[] plain=c.doFinal(blob,13,blob.length-13);
  try(var in=new DataInputStream(new ByteArrayInputStream(plain))){
   String phase=in.readUTF();State state=switch(phase){
    case "EMPTY"->State.empty();
    case "PENDING"->State.pending(new BrowserGrant.Pending(in.readUTF(),in.readUTF(),in.readLong()),in.readUTF(),in.readLong());
    case "SESSION","REVOKING"->{String owner=in.readUTF(),pair=in.readUTF();boolean revoking=phase.equals("REVOKING");
     yield State.session(MorroviaApi.Session.fromServerCookie(STAGE,pair+"; Path=/; Secure; HttpOnly",owner),revoking);}
    default->throw new IOException("Unsupported account format");
   };
   if(in.available()!=0)throw new IOException("Invalid account format");return state;
  }finally{Arrays.fill(plain,(byte)0);}
 }
 static byte[] seal(State s,SecretKey key)throws IOException,GeneralSecurityException{
  var plain=new ByteArrayOutputStream();
  try(var d=new DataOutputStream(plain)){
   d.writeUTF(s.phase().name());
   switch(s.phase()){
    case PENDING->{d.writeUTF(s.pending().state());d.writeUTF(s.pending().verifier());d.writeLong(s.pending().started());d.writeUTF(s.returnId());d.writeLong(s.returnRev());}
    case SESSION,REVOKING->{d.writeUTF(s.session().ownerId());d.writeUTF(s.session().cookieFor(STAGE));}
    default->{}
   }
  }
  var cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,key);cipher.updateAAD(AAD);
  byte[] nonce=cipher.getIV();if(nonce.length!=12)throw new GeneralSecurityException("Unsupported device key");
  byte[] input=plain.toByteArray(),ciphertext;
  try{ciphertext=cipher.doFinal(input);}finally{Arrays.fill(input,(byte)0);}
  var blob=new ByteArrayOutputStream();blob.write(1);blob.write(nonce);blob.write(ciphertext);return blob.toByteArray();
 }
 static boolean same(State a,State b){
  if(a.phase()!=b.phase())return false;
  return switch(a.phase()){
   case EMPTY->true;
   case PENDING->a.pending().equals(b.pending())&&a.returnId().equals(b.returnId())&&a.returnRev()==b.returnRev();
   case SESSION,REVOKING->a.session().ownerId().equals(b.session().ownerId())&&a.session().cookieFor(STAGE).equals(b.session().cookieFor(STAGE));
  };
 }
 void store(State s)throws IOException,GeneralSecurityException{
  byte[] blob=seal(s,key(true));FileOutputStream out=file.startWrite();
  try{out.write(blob);file.finishWrite(out);}
  catch(IOException|RuntimeException e){file.failWrite(out);throw e;}
  // AtomicFile can report some finish/rename failures without throwing. Never acknowledge a missing transition.
  if(!same(s,load()))throw new IOException("Device account was not committed");
 }
}
