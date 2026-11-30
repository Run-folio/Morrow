package com.morrovia.android;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewConfiguration;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;

/** Fixed native district-scale view. No tiles, synthetic streets, booking data or geocoding.
 * The companion list provides labeled, accessible controls for the same candidate IDs.
 */
final class StayCandidateMap extends View {
 private static final int SEA=0xffe8e6f7,LAND=0xfff8f7fc,EDGE=0xffc5bdeb,SIGNAL=0xffd01866;
 private static final String GEOGRAPHY="map/natural-earth-50m.bin.gz";
 private static CompletableFuture<List<BasicRouteMapProjection.Outline>> sharedOutline;
 private record Marker(String id,String number,BasicRouteMapProjection.Pixel at){}
 private final PlannerActivity activity;
 private final StayChoicesReadModel model;
 private final Consumer<String> onSelected;
 private final Paint fill=new Paint(Paint.ANTI_ALIAS_FLAG),border=new Paint(Paint.ANTI_ALIAS_FLAG),label=new Paint(Paint.ANTI_ALIAS_FLAG);
 private final float touchSlopSquared,hitRadiusSquared;
 private final List<Marker> markers=new ArrayList<>();
 private final List<Path> terrain=new ArrayList<>();
 private List<BasicRouteMapProjection.Outline> outlines=List.of();
 private BasicRouteMapProjection fit;
 private double factor=1;
 private Boolean ready;
 private Consumer<Boolean> onReady;
 private String active;
 private Marker down,clicked;
 private float downX,downY;

 StayCandidateMap(PlannerActivity a,StayChoicesReadModel model,String selectedCandidateId,Consumer<String> onSelected){
  super(a);activity=a;this.model=model;this.onSelected=onSelected;
  setSelectedCandidate(selectedCandidateId);
  setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);setFocusable(false);
  border.setStyle(Paint.Style.STROKE);
  label.setTypeface(a.text("",12,PlannerActivity.NAVY,true).getTypeface());
  label.setTextAlign(Paint.Align.CENTER);label.setTextSize(dp(12));label.setColor(PlannerActivity.WHITE);
  float slop=ViewConfiguration.get(a).getScaledTouchSlop(),radius=dp(22);
  touchSlopSquared=slop*slop;hitRadiusSquared=radius*radius;
  if(model.center()!=null||!model.candidates().isEmpty())load(a.getApplicationContext()).thenAccept(value->post(()->{
   outlines=value;terrain();ready=!value.isEmpty();report();invalidate();
  }));else ready=false;
 }
 void onBasemapReady(Consumer<Boolean> callback){onReady=callback;report();}
 private void report(){if(ready!=null&&onReady!=null){var callback=onReady;onReady=null;callback.accept(ready);}}
 void setSelectedCandidate(String id){active=model.candidate(id)==null?null:id;invalidate();}

 private int dp(int value){return activity.dp(value);}
 private static synchronized CompletableFuture<List<BasicRouteMapProjection.Outline>> load(Context app){
  if(sharedOutline==null)sharedOutline=CompletableFuture.supplyAsync(()->{
   try(var stream=app.getAssets().open(GEOGRAPHY)){return BasicRouteMapProjection.readOutline(stream);}
   catch(IOException unavailable){return List.of();}
  });
  return sharedOutline;
 }
 private static BasicRouteMapProjection.Geo geo(StayChoicesReadModel.Point p){return new BasicRouteMapProjection.Geo(p.longitude(),p.latitude());}
 private BasicRouteMapProjection.Pixel scale(BasicRouteMapProjection.Pixel p){
  float x=getWidth()/2f,y=getHeight()/2f;
  return new BasicRouteMapProjection.Pixel(x+(p.x()-x)*factor,y+(p.y()-y)*factor);
 }
 @Override protected void onSizeChanged(int width,int height,int oldWidth,int oldHeight){
  super.onSizeChanged(width,height,oldWidth,oldHeight);
  var coords=new ArrayList<BasicRouteMapProjection.Geo>();
  if(model.center()!=null)coords.add(geo(model.center()));
  for(var row:model.candidates())coords.add(geo(row.coordinates()));
  markers.clear();factor=1;
  fit=BasicRouteMapProjection.fit(coords,width,height,dp(30));
  if(fit==null){terrain.clear();return;}
  var all=coords.stream().map(fit::position).collect(java.util.stream.Collectors.toList());
  var horizontal=all.stream().mapToDouble(BasicRouteMapProjection.Pixel::x).summaryStatistics();
  var vertical=all.stream().mapToDouble(BasicRouteMapProjection.Pixel::y).summaryStatistics();
  // Widen the geographic focus naturally when actual results are close; do not
  // offset a point to force overlapping places apart. The list resolves those.
  factor=Math.max(1,Math.min(24,Math.min(
   (width-2.0*dp(30))/Math.max(1,horizontal.getMax()-horizontal.getMin()),
   (height-2.0*dp(30))/Math.max(1,vertical.getMax()-vertical.getMin()))));
  int number=0;
  for(var row:model.candidates())markers.add(new Marker(row.id(),Integer.toString(++number),scale(fit.position(geo(row.coordinates())))));
  terrain();
 }
 private void terrain(){
  terrain.clear();if(fit==null)return;
  for(var boundary:outlines){
   if(scale(fit.project(0,boundary.south())).y()<0||scale(fit.project(0,boundary.north())).y()>getHeight())continue;
   double midpoint=(boundary.west()+boundary.east())/2;
   double nearest=BasicRouteMapProjection.wrap(midpoint,fit.centreLongitude())-midpoint;
   for(int copy=-1;copy<=1;copy++){
    double offset=nearest+360*copy;
    if(scale(fit.project(boundary.west()+offset,0)).x()>getWidth()||scale(fit.project(boundary.east()+offset,0)).x()<0)continue;
    var path=new Path();path.setFillType(Path.FillType.EVEN_ODD);
    for(var ring:boundary.rings()){
     int i=0;
     for(var point:ring){var p=scale(fit.project(point.longitude()+offset,point.latitude()));
      if(i++==0)path.moveTo((float)p.x(),(float)p.y());else path.lineTo((float)p.x(),(float)p.y());
     }
     path.close();
    }
    terrain.add(path);
   }
  }
 }
 @Override protected void onDraw(Canvas c){
  c.drawColor(SEA);fill.setColor(LAND);border.setColor(EDGE);border.setStrokeWidth(dp(1));
  for(var outline:terrain)c.drawPath(outline,fill);
  for(var outline:terrain)c.drawPath(outline,border);
  for(var marker:markers)if(!marker.id().equals(active))draw(c,marker,false);
  for(var marker:markers)if(marker.id().equals(active)){draw(c,marker,true);break;}
 }
 private void draw(Canvas c,Marker marker,boolean selected){
  float x=(float)marker.at().x(),y=(float)marker.at().y();
  fill.setColor(PlannerActivity.WHITE);c.drawCircle(x,y,dp(selected?19:16),fill);
  fill.setColor(selected?SIGNAL:PlannerActivity.NAVY);c.drawCircle(x,y,dp(selected?16:13),fill);
  c.drawText(marker.number(),x,y-(label.ascent()+label.descent())/2,label);
 }
 private Marker markerAt(float x,float y){
  Marker winner=null;double best=hitRadiusSquared;
  for(int i=markers.size()-1;i>=0;i--){
   var point=markers.get(i);
   double dx=point.at().x()-x,dy=point.at().y()-y,distance=dx*dx+dy*dy;
   if(distance<best||distance==best&&point.id().equals(active)){winner=point;best=distance;}
  }
  return winner;
 }
 @Override public boolean onTouchEvent(MotionEvent event){
  if(onSelected==null)return false;
  float x=event.getX(),y=event.getY();
  switch(event.getActionMasked()){
   case MotionEvent.ACTION_DOWN->{down=markerAt(x,y);downX=x;downY=y;return down!=null;}
   case MotionEvent.ACTION_MOVE->{float dx=x-downX,dy=y-downY;if(dx*dx+dy*dy>touchSlopSquared)down=null;return true;}
   case MotionEvent.ACTION_UP->{
    var here=markerAt(x,y);if(down!=null&&down==here){clicked=here;performClick();}
    down=null;return true;
   }
   case MotionEvent.ACTION_CANCEL,MotionEvent.ACTION_POINTER_DOWN->{down=null;return true;}
   default->{return down!=null;}
  }
 }
 @Override public boolean performClick(){
  super.performClick();var marker=clicked;clicked=null;
  if(marker==null||onSelected==null)return false;
  onSelected.accept(marker.id());return true;
 }
}
