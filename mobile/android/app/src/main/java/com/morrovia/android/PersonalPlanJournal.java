package com.morrovia.android;

import android.content.Context;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.AtomicFile;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.util.Arrays;
import javax.crypto.*;
import javax.crypto.spec.GCMParameterSpec;
import org.json.JSONException;

/** A single private, owner/trip-bound plan draft or immutable write attempt; no backup or autopromotion. */
final class PersonalPlanJournal {
 private static final int LIMIT=16_384;
 private static final String ALIAS="morrovia.android.personalplans.v1";
 record Record(PersonalPlan.Target target,String revision,PersonalPlan.Fields fields,String body,String editPlanId){
  static Record draft(PersonalPlan.Target target,String revision,PersonalPlan.Fields fields){PersonalPlan.revision(revision);return new Record(target,revision,fields,null,null);}
  static Record request(PersonalPlan.Command command){return new Record(command.plan().target(),command.revision(),command.plan().fields(),command.body(),null);}
  static Record editDraft(String planId,PersonalPlan.Target target,String revision,PersonalPlan.Fields fields){
   PersonalPlan.revision(revision);
   if(!ApiContract.isPlanId(planId))throw new IllegalArgumentException("Invalid personal plan");
   return new Record(target,revision,fields,null,planId);
  }
  static Record edit(PersonalPlan.Edit command){return new Record(command.plan().target(),command.revision(),command.plan().fields(),command.body(),command.plan().id());}
  Record withFields(PersonalPlan.Fields next){return isEdit()?editDraft(editPlanId,target,revision,next):draft(target,revision,next);}
  boolean attempted(){return body!=null;}
  boolean isEdit(){return editPlanId!=null;}
  // Equal fields alone cannot prove a mutation to an existing ID. Never infer an edit receipt on reopen.
  PersonalPlan.Command recoverableAdd()throws JSONException{return attempted()&&!isEdit()?PersonalPlan.parse(body):null;}
  @Override public String toString(){return attempted()?"Personal plan pending save":"Personal plan draft";}
 }
 private final File root;
 PersonalPlanJournal(Context c){root=c.getNoBackupFilesDir();}
 private static byte[] scope(String owner,String trip){return ("morrovia.android.personalplans.v1\n"+owner+"\n"+trip).getBytes(StandardCharsets.UTF_8);}
 private static byte[] aad(String owner,String trip,int version){return version==1?scope(owner,trip):("edit.v2\n"+new String(scope(owner,trip),StandardCharsets.UTF_8)).getBytes(StandardCharsets.UTF_8);}
 private AtomicFile file(String owner,String trip)throws GeneralSecurityException{
  String name=java.util.Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(scope(owner,trip)));
  return new AtomicFile(new File(root,"personal-plan-"+name));
 }
 private static synchronized SecretKey key(boolean create)throws GeneralSecurityException,IOException{
  var keys=KeyStore.getInstance("AndroidKeyStore");keys.load(null);
  var old=keys.getKey(ALIAS,null);if(old instanceof SecretKey secret)return secret;
  if(!create||keys.containsAlias(ALIAS))throw new KeyStoreException("Personal plan key unavailable");
  var g=KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES,"AndroidKeyStore");
  g.init(new KeyGenParameterSpec.Builder(ALIAS,KeyProperties.PURPOSE_ENCRYPT|KeyProperties.PURPOSE_DECRYPT)
    .setKeySize(256).setBlockModes(KeyProperties.BLOCK_MODE_GCM).setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
    .setRandomizedEncryptionRequired(true).build());
  return g.generateKey();
 }
 synchronized Record read(String owner,String trip)throws IOException,GeneralSecurityException,JSONException{
  var f=file(owner,trip);
  try(var in=f.openRead()){return open(in.readNBytes(LIMIT+1),owner,trip,key(false));}
  catch(FileNotFoundException ex){if(hasCopy(f))throw ex;return null;}
 }
 synchronized void write(String owner,String trip,Record record)throws IOException,GeneralSecurityException,JSONException{
  var f=file(owner,trip);byte[] blob=seal(record,owner,trip,key(true));var out=f.startWrite();
  try{out.write(blob);f.finishWrite(out);}
  catch(IOException|RuntimeException e){f.failWrite(out);throw e;}
  if(!record.equals(read(owner,trip)))throw new IOException("Personal plan draft was not committed");
 }
 synchronized void remove(String owner,String trip,Record expected)throws IOException,GeneralSecurityException,JSONException{
  if(!expected.equals(read(owner,trip)))throw new IOException("Pending plan changed");
  var f=file(owner,trip);f.delete();
  if(hasCopy(f))throw new IOException("Could not clear confirmed plan");
 }
 private static boolean hasCopy(AtomicFile f){
  var base=f.getBaseFile();
  return base.exists()||new File(base.getPath()+".bak").exists()||new File(base.getPath()+".new").exists();
 }
 static byte[] seal(Record record,String owner,String trip,SecretKey key)throws IOException,GeneralSecurityException{
  var bytes=new ByteArrayOutputStream();int version=record.isEdit()?2:1;
  try(var out=new DataOutputStream(bytes)){
   out.writeBoolean(record.attempted());
   if(version==2)out.writeUTF(record.editPlanId());
   if(record.attempted())out.writeUTF(record.body());
   else{
    var f=record.fields();var t=record.target();
    out.writeUTF(record.revision());out.writeUTF(t.dayId());out.writeUTF(t.stopId());out.writeUTF(t.date());
    out.writeUTF(f.title());out.writeUTF(f.startsAt());out.writeUTF(f.location());out.writeUTF(f.notes());
   }
  }
  var cipher=Cipher.getInstance("AES/GCM/NoPadding");cipher.init(Cipher.ENCRYPT_MODE,key);cipher.updateAAD(aad(owner,trip,version));
  byte[] input=bytes.toByteArray(),nonce=cipher.getIV();bytes.reset();
  if(nonce.length!=12)throw new GeneralSecurityException("Unsupported encryption nonce");
  try{bytes.write(version);bytes.write(nonce);bytes.write(cipher.doFinal(input));}
  finally{Arrays.fill(input,(byte)0);}
  if(bytes.size()>LIMIT)throw new IOException("Personal plan journal is too large");
  return bytes.toByteArray();
 }
 static Record open(byte[] blob,String owner,String trip,SecretKey key)throws IOException,GeneralSecurityException,JSONException{
  if(blob.length<29||blob.length>LIMIT||(blob[0]!=1&&blob[0]!=2))throw new IOException("Unreadable personal plan journal");
  int version=blob[0];
  var cipher=Cipher.getInstance("AES/GCM/NoPadding");
  cipher.init(Cipher.DECRYPT_MODE,key,new GCMParameterSpec(128,Arrays.copyOfRange(blob,1,13)));cipher.updateAAD(aad(owner,trip,version));
  byte[] plain=cipher.doFinal(blob,13,blob.length-13);
  try(var in=new DataInputStream(new ByteArrayInputStream(plain))){
   Record result;
   boolean attempted=in.readBoolean();
   String planId=version==2?in.readUTF():null;
   if(attempted)result=version==2?Record.edit(PersonalPlan.parseEdit(planId,in.readUTF())):Record.request(PersonalPlan.parse(in.readUTF()));
   else{
    String rev=in.readUTF();var target=new PersonalPlan.Target(in.readUTF(),in.readUTF(),in.readUTF());
    var fields=new PersonalPlan.Fields(in.readUTF(),in.readUTF(),in.readUTF(),in.readUTF());
    result=version==2?Record.editDraft(planId,target,rev,fields):Record.draft(target,rev,fields);
   }
   if(in.available()!=0)throw new IOException("Unexpected personal plan draft format");
   return result;
  }finally{Arrays.fill(plain,(byte)0);}
 }
}
