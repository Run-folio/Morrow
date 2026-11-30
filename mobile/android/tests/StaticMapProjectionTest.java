package com.morrovia.android;

import java.io.IOException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;

final class StaticMapProjectionTest {
 private static int checks;
 private static void expect(boolean answer,String reason){
  if(!answer)throw new AssertionError(reason);
  ++checks;
 }
 public static void main(String[] args)throws IOException{
  var east=new BasicRouteMapProjection.Geo(179.9,37);
  var west=new BasicRouteMapProjection.Geo(-179.9,37.3);
  var map=BasicRouteMapProjection.fit(List.of(east,west),400,280,24);
  expect(map!=null && Math.abs(map.centreLongitude())>=179.5,"Antimeridian route must centre on the Pacific seam");
  var a=map.position(east);var b=map.position(west);
  expect(a.x()<b.x() && b.x()-a.x()<330 && Math.abs(b.y()-a.y())<234,"Both endpoints use the short wrapped view");
  var connected=map.trace(List.of(east,west,east));
  expect(connected.get(0).equals(connected.get(2)) && connected.get(1).equals(b),"A repeated seam crossing preserves its local coordinates");
  var reverse=map.trace(List.of(west,east));expect(reverse.get(0).equals(b)&&reverse.get(1).equals(a),"Path direction does not change wraps");
  expect(map.worldWidth()>1000,"Shows a regional extent, not the entire globe");
  var one=BasicRouteMapProjection.fit(List.of(new BasicRouteMapProjection.Geo(138,35)),300,200,20);
  expect(one.position(new BasicRouteMapProjection.Geo(138,35)).equals(new BasicRouteMapProjection.Pixel(150,100))&&Double.isFinite(one.worldWidth()),"One point has a padded finite extent");
  expect(BasicRouteMapProjection.fit(List.of(),300,200,20)==null && BasicRouteMapProjection.fit(List.of(east),0,200,20)==null,"No invented centre for empty data or unmeasured view");
  var tokyo=new BasicRouteMapProjection.Geo(139.6917,35.6895);var osaka=new BasicRouteMapProjection.Geo(135.5023,34.6937);
  var japan=BasicRouteMapProjection.fit(List.of(tokyo,osaka),320,240,22);
  expect(japan.position(tokyo).x()>japan.position(osaka).x() && japan.position(tokyo).y()<japan.position(osaka).y(),"Conventional east/right, north/up orientation");

  var file=Path.of(args.length==0?"mobile/android/app/src/main/assets/map/natural-earth-50m.bin.gz":args[0]);
  expect(Files.size(file)<290_000,"Bound packaged map data size");
  byte[] packed=Files.readAllBytes(file);
  var terrain=BasicRouteMapProjection.readOutline(new java.io.ByteArrayInputStream(packed));
  expect(terrain.size()>500 && terrain.stream().mapToInt(p->p.rings().size()).sum()>terrain.size(),"Contains real land and interior country holes");
  expect(terrain.stream().anyMatch(p->p.west()<137&&p.east()>140&&p.south()<35&&p.north()>38),"Contains Japan’s real geographical extent");
  expect(terrain.stream().anyMatch(p->p.west()<=-178&&p.east()>=-177)&&terrain.stream().anyMatch(p->p.west()<=173&&p.east()>=179),"Land survives both sides of seam");
  try{BasicRouteMapProjection.readOutline(new java.io.ByteArrayInputStream(packed,0,44));throw new AssertionError("Truncated outline accepted");}
  catch(IOException expected){++checks;}
  System.out.println(checks+" basic map projection and bundled geography checks passed.");
 }
}
