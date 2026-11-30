package com.morrovia.android;

import java.io.IOException;
import java.net.CookieHandler;
import java.net.HttpURLConnection;
import java.net.URI;
import java.util.Locale;
import java.util.Set;
import java.util.function.BooleanSupplier;
import java.util.function.Consumer;

/** Listing image only: no first-party headers, web redirects, private cookie jar, or disk cache. */
final class ActivityPhotoTransport {
 static final int MAX_BYTES=1_500_000;
 private static final Set<String> FORMATS=Set.of("image/jpeg","image/png","image/webp");

 static boolean supportedMime(String mime){return mime!=null&&FORMATS.contains(mime.split(";",2)[0].strip().toLowerCase(Locale.ROOT));}
 static byte[] read(URI source,BooleanSupplier active,Consumer<HttpURLConnection> watch)throws IOException{
  if(source==null||ActivityInventoryReadModel.reviewedImage(source.toString())==null||!active.getAsBoolean()||CookieHandler.getDefault()!=null)return null;
  HttpURLConnection connection=(HttpURLConnection)source.toURL().openConnection();
  try{
   watch.accept(connection);
   if(!active.getAsBoolean()||CookieHandler.getDefault()!=null)return null;
   connection.setInstanceFollowRedirects(false);connection.setUseCaches(false);connection.setConnectTimeout(4_000);connection.setReadTimeout(5_000);
   connection.setRequestMethod("GET");
   connection.setRequestProperty("Accept","image/webp,image/jpeg,image/png");
   connection.setRequestProperty("Cache-Control","no-store");
   if(connection.getResponseCode()!=200||!active.getAsBoolean())return null;
   String mime=connection.getContentType();
   long advertised=connection.getContentLengthLong();
   if(!supportedMime(mime)||advertised==0||advertised>MAX_BYTES)return null;
   try(var stream=connection.getInputStream()){
    byte[] data=stream.readNBytes(MAX_BYTES+1);
    if(data.length==0||data.length>MAX_BYTES||!active.getAsBoolean())return null;
    return data;
   }
  }finally{connection.disconnect();watch.accept(null);}
 }
}
