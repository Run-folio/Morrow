package com.morrovia.android;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileNotFoundException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyStore;
import java.security.KeyStoreException;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.Base64;
import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONException;

/** One exact mapped-stay command per verified owner/trip. Never expires, overwrites or clears on GET. */
final class StayPlanJournal {
 private static final int LIMIT=16_384,VERSION=1,NONCE_BYTES=12,TAG_BYTES=16;
 private static final String ALIAS="morrovia.android.stayplan.v1";
 private static final Object LOCK=new Object();
 private final File root;
 StayPlanJournal(Context context){root=context.getNoBackupFilesDir();}

 private static byte[] scope(String owner,String trip){
  MobileStayPlan.requireScope(owner,trip);
  return (ALIAS+"\n"+owner+"\n"+trip).getBytes(StandardCharsets.UTF_8);
 }
 private AtomicFile file(String owner,String trip)throws GeneralSecurityException{
  var hash=MessageDigest.getInstance("SHA-256").digest(scope(owner,trip));
  return new AtomicFile(new File(root,"stay-plan-"+Base64.getUrlEncoder().withoutPadding().encodeToString(hash)));
 }
 private static SecretKey key(boolean create)throws GeneralSecurityException,IOException{
  var store=KeyStore.getInstance("AndroidKeyStore");store.load(null);
  var existing=store.getKey(ALIAS,null);if(existing instanceof SecretKey secret)return secret;
  if(!create||store.containsAlias(ALIAS))throw new KeyStoreException("Stay plan key unavailable");
  var generator=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
  generator.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
    .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
    .setRandomizedEncryptionRequired(true).build());
  return generator.generateKey();
 }
 MobileStayPlan.Command read(String owner,String trip)throws IOException,GeneralSecurityException,JSONException{
  synchronized(LOCK){return read(file(owner,trip),owner,trip);}
 }
 private static MobileStayPlan.Command read(AtomicFile file,String owner,String trip)throws IOException,GeneralSecurityException,JSONException{
  try(var input=file.openRead()){return open(input.readNBytes(LIMIT+1),owner,trip,key(false));}
  catch(FileNotFoundException absent){if(hasCopy(file))throw absent;return null;}
 }

 void write(String owner,String trip,MobileStayPlan.Command command)throws IOException,GeneralSecurityException,JSONException{
  synchronized(LOCK){
   var file=file(owner,trip);var old=read(file,owner,trip);
   if(old!=null){
    if(!old.equals(command))throw new IOException("Another stay plan is still pending");
    return;
   }
   byte[] blob=seal(command,owner,trip,key(true));var output=file.startWrite();
   try{output.write(blob);file.finishWrite(output);}
   catch(IOException|RuntimeException failed){file.failWrite(output);throw failed;}
   if(!command.equals(read(file,owner,trip)))throw new IOException("Stay plan attempt was not committed");
  }
 }
 void removeConfirmed(String owner,String trip,MobileStayPlan.Command command,MobileStayPlan.Receipt receipt)
   throws IOException,GeneralSecurityException,JSONException{
  synchronized(LOCK){
   if(receipt==null||!receipt.proves(owner,trip,command))throw new IOException("Stay plan has not been confirmed");
   removeExact(owner,trip,command);
  }
 }
 /** Only after explicit user confirmation; an uncertain remote result may already exist. */
 void discard(String owner,String trip,MobileStayPlan.Command command)throws IOException,GeneralSecurityException,JSONException{
  synchronized(LOCK){removeExact(owner,trip,command);}
 }
 private void removeExact(String owner,String trip,MobileStayPlan.Command command)throws IOException,GeneralSecurityException,JSONException{
  var file=file(owner,trip);
  if(command==null||!command.equals(read(file,owner,trip)))throw new IOException("Pending stay plan changed");
  file.delete();
  if(hasCopy(file))throw new IOException("Could not clear pending stay plan");
 }
 private static boolean hasCopy(AtomicFile file){
  var base=file.getBaseFile();
  return base.exists()||new File(base.getPath()+".bak").exists()||new File(base.getPath()+".new").exists();
 }

 static byte[] seal(MobileStayPlan.Command command,String owner,String trip,SecretKey key)throws IOException,GeneralSecurityException{
  byte[] aad=scope(owner,trip);
  var buffer=new ByteArrayOutputStream();
  try(var data=new DataOutputStream(buffer)){
   data.writeUTF(command.body());data.writeUTF(command.candidateId());data.writeUTF(command.name());data.writeUTF(command.address());data.writeDouble(command.longitude());data.writeDouble(command.latitude());
  }
  var cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,key);cipher.updateAAD(aad);
  byte[] bytes=buffer.toByteArray(),nonce=cipher.getIV();buffer.reset();
  try{
   if(nonce.length!=NONCE_BYTES)throw new GeneralSecurityException("Unsupported stay-plan nonce");
   buffer.write(VERSION);buffer.write(nonce);buffer.write(cipher.doFinal(bytes));
  }finally{Arrays.fill(bytes,(byte)0);}
  if(buffer.size()>LIMIT)throw new IOException("Stay plan journal exceeded size limit");
  return buffer.toByteArray();
 }
 static MobileStayPlan.Command open(byte[] blob,String owner,String trip,SecretKey key)throws IOException,GeneralSecurityException,JSONException{
  if(blob.length<1+NONCE_BYTES+TAG_BYTES||blob.length>LIMIT||blob[0]!=VERSION)throw new IOException("Unreadable stay plan journal");
  int start=1+NONCE_BYTES;
  var cipher=Cipher.getInstance("AES/GCM/NoPadding");
  cipher.init(Cipher.DECRYPT_MODE,key,new GCMParameterSpec(TAG_BYTES*Byte.SIZE,Arrays.copyOfRange(blob,1,start)));
  cipher.updateAAD(scope(owner,trip));byte[] plain=cipher.doFinal(blob,start,blob.length-start);
  try(var data=new DataInputStream(new ByteArrayInputStream(plain))){
   var command=MobileStayPlan.parse(data.readUTF(),data.readUTF(),data.readUTF(),data.readUTF(),data.readDouble(),data.readDouble());
   if(data.read()!=-1)throw new IOException("Unexpected stay plan journal data");
   return command;
  }finally{Arrays.fill(plain,(byte)0);}
 }
}
