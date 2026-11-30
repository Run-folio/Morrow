package com.morrovia.android;

import java.io.*;
import java.net.*;
import java.util.Arrays;

final class ActivityPhotoTransportTest {
 private static TestConnection next;
 private static int opened;
 private static final URI HTTPS=URI.create("https://media.tacdn.com/photo.jpg");
 private static void check(boolean ok,String label){if(!ok)throw new AssertionError(label);}
 private static final class TestConnection extends HttpURLConnection{
  int status, reads;long length;String mime;byte[] bytes;boolean disconnected;Runnable responded;
  TestConnection(int code,long len,String mime,byte[] bytes)throws Exception{super(HTTPS.toURL());status=code;length=len;this.mime=mime;this.bytes=bytes;}
  public void connect(){}
  public boolean usingProxy(){return false;}
  public void disconnect(){disconnected=true;}
  public int getResponseCode(){if(responded!=null)responded.run();return status;}
  public long getContentLengthLong(){return length;}
  public String getContentType(){return mime;}
  public InputStream getInputStream(){reads++;return new ByteArrayInputStream(bytes);}
 }
 public static void main(String[] ignored)throws Exception{
  URL.setURLStreamHandlerFactory(protocol->!"https".equals(protocol)?null:new URLStreamHandler(){
   protected URLConnection openConnection(URL url){++opened;return next;}
  });
  byte[] image={1,2,3};next=new TestConnection(200,3,"image/jpeg",image);
  check(Arrays.equals(ActivityPhotoTransport.read(HTTPS,()->true,c->{}),image),"allowlisted image bytes");
  check(!next.getInstanceFollowRedirects()&&!next.getUseCaches()&&next.getRequestProperty("Cookie")==null&&next.getRequestProperty("Authorization")==null&&next.disconnected,"no redirect, cookie, auth or cache");
  next=new TestConnection(302,3,"image/jpeg",image);
  check(ActivityPhotoTransport.read(HTTPS,()->true,c->{})==null&&next.reads==0,"redirect isn’t read");
  next=new TestConnection(200,3,"image/svg+xml",image);
  check(ActivityPhotoTransport.read(HTTPS,()->true,c->{})==null&&next.reads==0,"SVG is never decoded");
  next=new TestConnection(200,9_000_000,"image/jpeg",image);
  check(ActivityPhotoTransport.read(HTTPS,()->true,c->{})==null&&next.reads==0,"reject announced oversize");
  next=new TestConnection(200,-1,"image/webp",new byte[ActivityPhotoTransport.MAX_BYTES+1]);
  check(ActivityPhotoTransport.read(HTTPS,()->true,c->{})==null,"reject unannounced oversize");
  next=new TestConnection(200,3,"image/png",image);
  var active=new java.util.concurrent.atomic.AtomicBoolean(true);next.responded=()->active.set(false);
  check(ActivityPhotoTransport.read(HTTPS,active::get,c->{})==null&&next.reads==0&&next.disconnected,"cancelled lifecycle never reads an old response");
  check(!ActivityPhotoTransport.supportedMime("image/gif")&&ActivityPhotoTransport.supportedMime("image/png"),"allow the same formats after raster sniffing");
  int before=opened;
  check(ActivityPhotoTransport.read(HTTPS,()->false,c->{})==null&&opened==before,"lifecycle cancellation sends nothing");
  check(ActivityPhotoTransport.read(URI.create("https://media.tacdn.com.bad.invalid/a.png"),()->true,c->{})==null&&opened==before,"only intended CDN hostname");
  CookieHandler.setDefault(new CookieManager());
  try{check(ActivityPhotoTransport.read(HTTPS,()->true,c->{})==null&&opened==before,"never use a process-wide cookie jar");}
  finally{CookieHandler.setDefault(null);}
  System.out.println("PASS bounded Viator photo transport: HTTPS allowlist, no redirect/cookie/cache, MIME and size caps, lifecycle.");
 }
}
