package com.morrovia.android;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.*;
import java.util.zip.CRC32;

/** Private local guest checkpoint, not proof that a trip was saved to an account. */
final class DraftCheckpoint {
 static final int MAX_BYTES=4_100_000;
 private static final int MAGIC=0x4d524f31;
 record Restored(TripEditor editor,String canonical){}
 static byte[] write(TripEditor t,String canonical)throws IOException{
  var bytes=new ByteArrayOutputStream();var out=new DataOutputStream(bytes);
  out.writeInt(MAGIC);out.writeUTF(t.id());out.writeLong(t.revision());out.writeInt(t.travellers());out.writeBoolean(t.manual());
  out.writeUTF(t.start()==null?"":t.start().toString());out.writeUTF(t.end()==null?"":t.end().toString());out.writeInt(t.stops().size());
  for(var s:t.stops()){var p=s.place();out.writeUTF(s.id());out.writeUTF(p.canonicalId());out.writeUTF(p.name());out.writeUTF(p.country());out.writeDouble(p.lon());out.writeDouble(p.lat());out.writeInt(s.nights());}
  byte[] doc=canonical==null?new byte[0]:canonical.getBytes(StandardCharsets.UTF_8);
  if(doc.length>4_000_000)throw new IOException("Draft response is too large");
  out.writeInt(doc.length);out.write(doc);out.flush();var crc=new CRC32();crc.update(bytes.toByteArray());out.writeInt((int)crc.getValue());
  if(bytes.size()>MAX_BYTES)throw new IOException("Draft is too large");return bytes.toByteArray();
 }
 static Restored read(byte[] src)throws IOException{
  if(src==null||src.length<12||src.length>MAX_BYTES)throw new IOException("Unsupported draft");
  var crc=new CRC32();crc.update(src,0,src.length-4);
  try(var all=new DataInputStream(new ByteArrayInputStream(src))){
   if(all.readInt()!=MAGIC)throw new IOException("Unknown draft format");
   String id=all.readUTF();if(!id.matches("trip-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}"))throw new IOException("Invalid trip");
   long rev=all.readLong();int people=all.readInt();boolean manual=all.readBoolean();
   if(rev<0||people<1||people>16)throw new IOException("Invalid draft metadata");
   var a=date(all.readUTF());var b=date(all.readUTF());if((a==null)!=(b==null))throw new IOException("Incomplete date pair");
   int count=all.readInt();if(count<0||count>24)throw new IOException("Invalid stop count");
   var stops=new ArrayList<TripEditor.Stop>();var unique=new HashSet<String>();String prefix=id+"-stop-";
   for(int i=0;i<count;i++){
    var key=all.readUTF();if(!key.startsWith(prefix)||!key.substring(prefix.length()).matches("[a-zA-Z0-9-]{1,40}")||!unique.add(key))throw new IOException("Invalid stop");
    var place=new TripEditor.Place(all.readUTF(),all.readUTF(),all.readUTF(),all.readDouble(),all.readDouble());int nights=all.readInt();
    if(nights<0)throw new IOException("Invalid nights");stops.add(new TripEditor.Stop(key,place,nights));
   }
   int size=all.readInt();if(size<0||size>4_000_000||all.available()!=size+4)throw new IOException("Incomplete draft");
   byte[] payload=new byte[size];all.readFully(payload);if(all.readInt()!=(int)crc.getValue())throw new IOException("Damaged draft");
   return new Restored(new TripEditor(id,stops,a,b,people,manual,rev),size==0?null:new String(payload,StandardCharsets.UTF_8));
  }catch(RuntimeException e){throw new IOException("Invalid local draft",e);}
 }
 private static LocalDate date(String s){return s.isEmpty()?null:LocalDate.parse(s);}
}
