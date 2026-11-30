package com.morrovia.android;

import java.io.BufferedInputStream;
import java.io.DataInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.zip.GZIPInputStream;

/** Geometry for the bundled regional basemap. No device, network, or route provider dependency. */
final class BasicRouteMapProjection {
 record Geo(double longitude,double latitude){}
 record Pixel(double x,double y){}
 // Rings are pre-clipped to the world seam, and include holes.
 record Outline(List<List<Geo>> rings,double west,double east,double south,double north){}

 private static final int MAGIC=0x4e453530; // NE50
 private final double centreLongitude,centreLatitude,midX,midY,scaleX,scaleY;
 private BasicRouteMapProjection(double centreLongitude,double centreLatitude,double midX,double midY,double scaleX,double scaleY){
  this.centreLongitude=centreLongitude;this.centreLatitude=centreLatitude;this.midX=midX;
  this.midY=midY;this.scaleX=scaleX;this.scaleY=scaleY;
 }

 static BasicRouteMapProjection fit(List<Geo> coordinates,int width,int height,int inset){
  if(coordinates.isEmpty()||width<1||height<1)return null;
  double[] longitudes=new double[coordinates.size()];
  double south=90,north=-90;
  for(int i=0;i<coordinates.size();i++){
   Geo point=coordinates.get(i);
   longitudes[i]=wrap(point.longitude(),180);
   south=Math.min(south,point.latitude());north=Math.max(north,point.latitude());
  }
  Arrays.sort(longitudes);
  double largestGap=-1,start=0;
  for(int i=0;i<longitudes.length;i++){
   double next=i+1==longitudes.length?longitudes[0]+360:longitudes[i+1];
   double gap=next-longitudes[i];
   if(gap>largestGap){largestGap=gap;start=next;}
  }
  double span=360-largestGap;
  double centreLon=wrap(start+span/2,0),centreLat=(south+north)/2;
  // Local equirectangular fit; maintain a modest regional extent even for one
  // stop and do not collapse longitude at the poles.
  double aspect=Math.max(.08,Math.cos(Math.toRadians(centreLat)));
  double availableWidth=Math.max(1,width-2.0*inset),availableHeight=Math.max(1,height-2.0*inset);
  double scale=Math.min(availableWidth/Math.max(1.2,span*aspect),availableHeight/Math.max(1.2,north-south));
  return new BasicRouteMapProjection(centreLon,centreLat,width/2.0,height/2.0,scale*aspect,scale);
 }

 static double wrap(double longitude,double reference){
  return longitude+360*Math.floor((reference-longitude+180)/360);
 }

 double centreLongitude(){return centreLongitude;}
 double worldWidth(){return 360*scaleX;}
 Pixel position(Geo point){return project(wrap(point.longitude(),centreLongitude),point.latitude());}
 Pixel project(double longitude,double latitude){
  return new Pixel(midX+(longitude-centreLongitude)*scaleX,midY+(centreLatitude-latitude)*scaleY);
 }
 List<Pixel> trace(List<Geo> points){
  double last=centreLongitude;
  var projected=new ArrayList<Pixel>(points.size());
  for(Geo p:points){
   last=wrap(p.longitude(),last);
   projected.add(project(last,p.latitude()));
  }
  return projected;
 }

 static List<Outline> readOutline(InputStream packed)throws IOException{
  try(var in=new DataInputStream(new BufferedInputStream(new GZIPInputStream(packed)))){
   if(in.readInt()!=MAGIC)throw new IOException("Unknown map asset");
   int count=in.readUnsignedShort(),totalPoints=0;
   if(count<1||count>4096)throw new IOException("Unexpected polygon count");
   var outlines=new ArrayList<Outline>(count);
   for(int i=0;i<count;i++){
    int rings=in.readUnsignedShort();
    if(rings<1||rings>64)throw new IOException("Unexpected map ring count");
    double west=180,east=-180,south=90,north=-90;
    var polygon=new ArrayList<List<Geo>>(rings);
    for(int r=0;r<rings;r++){
     int n=in.readUnsignedShort(),x=0,y=0;
     totalPoints+=n;
     if(n<3||totalPoints>110000)throw new IOException("Unexpected number of map points");
     var ring=new ArrayList<Geo>(n);
     for(int j=0;j<n;j++){
      x=(short)(x+in.readUnsignedShort());
      y=(short)(y+in.readUnsignedShort());
      if(Math.abs(x)>18000||Math.abs(y)>9000)throw new IOException("Map point outside world");
      double lon=x/100.0,lat=y/100.0;
      west=Math.min(west,lon);east=Math.max(east,lon);south=Math.min(south,lat);north=Math.max(north,lat);
      ring.add(new Geo(lon,lat));
     }
     polygon.add(List.copyOf(ring));
    }
    outlines.add(new Outline(List.copyOf(polygon),west,east,south,north));
   }
   if(in.read()!=-1)throw new IOException("Unexpected trailing map bytes");
   return List.copyOf(outlines);
  }
 }
}
