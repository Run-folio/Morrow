package com.morrovia.android;

import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.DashPathEffect;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.PathMeasure;
import android.graphics.PorterDuff;
import android.graphics.PorterDuffColorFilter;
import android.graphics.RectF;
import android.text.TextPaint;
import android.text.TextUtils;
import android.view.MotionEvent;
import android.view.ScaleGestureDetector;
import android.view.View;
import android.view.ViewConfiguration;
import android.view.animation.DecelerateInterpolator;
import java.io.IOException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.function.Consumer;

/** Natural Earth outlines and the actual saved route, with bounded magnification.
 * The companion Route stops / transfers sheet exposes the same content and actions
 * to keyboard and assistive technology without inaccessible Canvas hit regions.
 * The optional onboarding constructor uses the same rendering primitives but no trip state.
 */
final class BasicRouteMapView extends View {
 private static final int SEA=0xffe8e6f7,LAND=0xfff8f7fc,EDGE=0xffc5bdeb,SIGNAL=0xffd01866;
 private static final int MARKER_BG=0xfff1edfa;
 private static final String GEOGRAPHY="map/natural-earth-50m.bin.gz";
 private static CompletableFuture<List<BasicRouteMapProjection.Outline>> sharedOutline;
 private record Stroke(Path path,boolean approximate,boolean selected){}
 private record Pin(BasicRouteMapProjection.Pixel where,String label,int exampleIndex){}
 private record Label(RectF rectangle,String label){}
 private record Transfer(String id,BasicRouteMapProjection.Pixel where,String graphic,boolean selected){}
 private final PlannerActivity activity;
 private final RouteMapReadModel route;
 private final String selectedLegId;
 private final Consumer<String> onLegSelected;
 private final Consumer<Integer> onExampleStop;
 private final Map<String,String> iconByLeg=new HashMap<>();
 private final Map<String,Bitmap> icons=new HashMap<>();
 private final Paint fill=new Paint(Paint.ANTI_ALIAS_FLAG);
 private final Paint border=new Paint(Paint.ANTI_ALIAS_FLAG);
 private final Paint glyph=new Paint(Paint.ANTI_ALIAS_FLAG|Paint.FILTER_BITMAP_FLAG);
 private final TextPaint text=new TextPaint(Paint.ANTI_ALIAS_FLAG);
 private DashPathEffect estimate;
 private final float hitRadiusSquared;
 private final MapTouchIntent touch;
 private final ScaleGestureDetector pinch;
 private BasicRouteMapViewport.View viewport;
 private Consumer<BasicRouteMapViewport.View> viewportChanged;
 private BasicRouteMapProjection projection;
 private List<BasicRouteMapProjection.Outline> outlines=List.of();
 private final List<Path> terrain=new ArrayList<>();
 private final List<Stroke> strokes=new ArrayList<>();
 private final List<Pin> stops=new ArrayList<>();
 private final List<Transfer> transfers=new ArrayList<>();
 private final List<Label> labels=new ArrayList<>();
 private final Map<BasicRouteMapProjection.Pixel,String> cityLabels=new LinkedHashMap<>();
 private Boolean ready;
 private Consumer<Boolean> onReady;
 private Transfer down,clicked;
 private Pin downExample,clickedExample;
 private TourMapExample.Frame exampleFrame=TourMapExample.initial();
 private final Path exampleTrack=new Path(),visibleTrack=new Path();
 private final PathMeasure exampleMeasure=new PathMeasure();
 private float revealFraction;
 private ValueAnimator routeReveal;
 private int pointer=-1;
 private float lastX,lastY,spanX,spanY;

 BasicRouteMapView(PlannerActivity activity,RouteMapReadModel route,String selectedLegId,BasicRouteMapViewport.View initial,Consumer<String> onLegSelected){
  this(activity,java.util.Objects.requireNonNull(route),selectedLegId,initial,onLegSelected,null);
 }
 BasicRouteMapView(PlannerActivity activity,Consumer<Integer> onExampleStop){
  this(activity,null,null,BasicRouteMapViewport.fitted(),null,onExampleStop);
 }
 private BasicRouteMapView(PlannerActivity activity,RouteMapReadModel route,String selectedLegId,BasicRouteMapViewport.View initial,
                           Consumer<String> onLegSelected,Consumer<Integer> onExampleStop){
  super(activity);
  this.activity=activity;this.route=route;this.selectedLegId=selectedLegId;this.onLegSelected=onLegSelected;this.onExampleStop=onExampleStop;
  viewport=initial;
  setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
  setFocusable(false);
  text.setTypeface(activity.text("",10,PlannerActivity.NAVY,true).getTypeface());
  border.setStyle(Paint.Style.STROKE);border.setStrokeCap(Paint.Cap.ROUND);border.setStrokeJoin(Paint.Join.ROUND);
  prepareDash();
  glyph.setColorFilter(new PorterDuffColorFilter(SIGNAL,PorterDuff.Mode.SRC_IN));
  float radius=dp(22);hitRadiusSquared=radius*radius;
  touch=new MapTouchIntent(ViewConfiguration.get(activity).getScaledTouchSlop());
  pinch=new ScaleGestureDetector(activity,new ScaleGestureDetector.SimpleOnScaleGestureListener(){
   @Override public boolean onScaleBegin(ScaleGestureDetector detector){
    touch.cancelTap();downExample=null;holdScroll(true);spanX=detector.getFocusX();spanY=detector.getFocusY();return true;
   }
   @Override public boolean onScale(ScaleGestureDetector detector){
    float x=detector.getFocusX(),y=detector.getFocusY();
    var panned=viewport.panBy(x-spanX,y-spanY,getWidth(),getHeight());
    applyViewport(panned.zoomAt(detector.getScaleFactor(),x,y,getWidth(),getHeight()));
    spanX=x;spanY=y;return true;
   }
  });
  pinch.setQuickScaleEnabled(false);pinch.setStylusScaleEnabled(false);
  if(route!=null)for(var leg:route.transport().legs())iconByLeg.put(leg.id(),TransportDisplay.graphic(leg.mode()));
  if(route!=null)for(var leg:route.legs()){
   String asset=iconByLeg.get(leg.id());
   if(asset!=null&&!icons.containsKey(asset)){
    try(var stream=activity.getAssets().open("transport/"+asset+".png")){icons.put(asset,BitmapFactory.decodeStream(stream));}
    catch(IOException missing){icons.put(asset,null);}
   }
  }
  loadOutline(activity.getApplicationContext()).thenAccept(result->post(()->{
   outlines=result;rebuildTerrain();ready=!result.isEmpty();reportIfReady();invalidate();
  }));
 }

 private static synchronized CompletableFuture<List<BasicRouteMapProjection.Outline>> loadOutline(Context app){
  if(sharedOutline==null){
   sharedOutline=CompletableFuture.supplyAsync(()->{
    try(var stream=app.getAssets().open(GEOGRAPHY)){return BasicRouteMapProjection.readOutline(stream);}
    catch(IOException unavailable){return List.of();}
   });
  }
  return sharedOutline;
 }
 void onBasemapReady(Consumer<Boolean> listener){onReady=listener;reportIfReady();}
 void onViewportChanged(Consumer<BasicRouteMapViewport.View> listener){viewportChanged=listener;listener.accept(viewport);}
 void magnify(double factor){applyViewport(viewport.zoomAt(factor,getWidth()/2.0,getHeight()/2.0,getWidth(),getHeight()));}
 void resetViewport(){applyViewport(BasicRouteMapViewport.fitted());}
 void showExample(int stopIndex,boolean routeVisible,boolean animate){
  if(route!=null)return;
  var previous=exampleFrame;
  var next=previous.change(stopIndex,routeVisible);
  boolean motion=animate&&android.animation.ValueAnimator.areAnimatorsEnabled()&&isAttachedToWindow();
  if(next==previous){
   if(!motion&&routeReveal!=null){finishReveal();postInvalidateOnAnimation();}
   return;
  }
  exampleFrame=next;
  if(next.shouldRevealFrom(previous,motion))startReveal();
  else if(!motion||!next.routeVisible())finishReveal();
  postInvalidateOnAnimation();
 }
 private void startReveal(){
  finishReveal();
  revealFraction=0f;
  var animator=ValueAnimator.ofFloat(0f,1f);
  routeReveal=animator;
  animator.setStartDelay(TourMapExample.REVEAL_DELAY_MS);
  animator.setDuration(TourMapExample.REVEAL_MS);
  animator.setInterpolator(new DecelerateInterpolator());
  animator.addUpdateListener(value->{
   if(routeReveal!=value)return;
   revealFraction=(float)value.getAnimatedValue();postInvalidateOnAnimation();
  });
  animator.addListener(new AnimatorListenerAdapter(){
   @Override public void onAnimationEnd(Animator animation){
    if(routeReveal!=animation)return;
    routeReveal=null;revealFraction=1f;postInvalidateOnAnimation();
   }
  });
  animator.start();
 }
 private void finishReveal(){
  var running=routeReveal;routeReveal=null;
  if(running!=null)running.cancel();
  revealFraction=exampleFrame.routeVisible()?1f:0f;
 }
 @Override protected void onDetachedFromWindow(){
  finishReveal();downExample=null;clickedExample=null;
  super.onDetachedFromWindow();
 }
 boolean canMove(double x,double y){return viewport.canPan(x*getWidth(),y*getHeight(),getWidth(),getHeight());}
 void pan(double x,double y){applyViewport(viewport.panBy(x*getWidth(),y*getHeight(),getWidth(),getHeight()));}
 private void applyViewport(BasicRouteMapViewport.View next){
  if(viewport.equals(next))return;
  viewport=next;prepareDash();prepareLabels();postInvalidateOnAnimation();
  if(viewportChanged!=null)viewportChanged.accept(next);
 }
 private void prepareDash(){
  float dash=(float)(dp(4)/viewport.zoom());
  estimate=new DashPathEffect(new float[]{dash,dash},0);
 }
 private void holdScroll(boolean value){if(getParent()!=null)getParent().requestDisallowInterceptTouchEvent(value);}
 private BasicRouteMapProjection.Pixel onScreen(BasicRouteMapProjection.Pixel p){return viewport.toScreen(p,getWidth(),getHeight());}
 private void reportIfReady(){if(ready!=null&&onReady!=null){var listener=onReady;onReady=null;listener.accept(ready);}}
 private int dp(float amount){return activity.dp(amount);}

 @Override protected void onSizeChanged(int width,int height,int oldWidth,int oldHeight){
  super.onSizeChanged(width,height,oldWidth,oldHeight);
  // The inset leaves room for stop names and transfer icons around the edge.
  if(route==null){projectExample(width,height);return;}
  List<BasicRouteMapProjection.Geo> fit=new ArrayList<>();
  for(var stop:route.stops())if(stop.coordinates()!=null)fit.add(geo(stop.coordinates()));
  for(var leg:route.legs()){
   fit.add(geo(leg.marker()));
   for(var path:leg.paths())for(var p:path.coordinates())fit.add(geo(p));
  }
  projection=BasicRouteMapProjection.fit(fit,width,height,dp(37));
  rebuildTerrain();strokes.clear();stops.clear();transfers.clear();labels.clear();cityLabels.clear();
  if(projection==null)return;

  for(var leg:route.legs()){
   String asset=iconByLeg.get(leg.id());
   if(asset==null)continue;
   boolean active=leg.id().equals(selectedLegId);
   transfers.add(new Transfer(leg.id(),projection.position(geo(leg.marker())),asset,active));
   for(var path:leg.paths()){
    var points=new ArrayList<BasicRouteMapProjection.Geo>(path.coordinates().size());
    for(var point:path.coordinates())points.add(geo(point));
    addRoutePath(projection.trace(points),"approximate".equals(path.kind()),active);
   }
  }
  // Repeated stops at identical coordinates share an honest map anchor. Their
  // independent occurrence identities stay numbered in the Route stops list.
  Map<BasicRouteMapProjection.Pixel,Integer> count=new HashMap<>();
  for(var stop:route.stops())if(stop.coordinates()!=null)count.merge(projection.position(geo(stop.coordinates())),1,Integer::sum);
  int position=0;
  for(var stop:route.stops()){
   position++;if(stop.coordinates()==null)continue;
   var where=projection.position(geo(stop.coordinates()));
   if(cityLabels.containsKey(where))continue;
   stops.add(new Pin(where,count.get(where)>1?"·":String.valueOf(position),-1));cityLabels.put(where,stop.name());
  }
  prepareLabels();
  if(viewportChanged!=null)viewportChanged.accept(viewport);
 }
 private void projectExample(int width,int height){
  var points=TourMapExample.stops().stream().map(TourMapExample.Stop::point).collect(java.util.stream.Collectors.toList());
  projection=BasicRouteMapProjection.fit(points,width,height,Math.min(dp(66),Math.min(width,height)/4));
  rebuildTerrain();stops.clear();cityLabels.clear();labels.clear();exampleTrack.reset();
  if(projection==null)return;
  var path=projection.trace(points);
  var first=path.get(0);
  exampleTrack.moveTo((float)first.x(),(float)first.y());
  for(int i=0;i<path.size();i++){
   var at=path.get(i);
   stops.add(new Pin(at,Integer.toString(i+1),i));cityLabels.put(at,TourMapExample.stops().get(i).name());
   if(i==0)continue;
   var previous=path.get(i-1);
   // This is the schematic sample connector, not a live transport path.
   double size=Math.hypot(at.x()-previous.x(),at.y()-previous.y());
   double bend=Math.min(dp(18),size*.18);
   exampleTrack.quadTo((float)((at.x()+previous.x())/2),(float)((at.y()+previous.y())/2+bend),(float)at.x(),(float)at.y());
  }
  exampleMeasure.setPath(exampleTrack,false);
  prepareLabels();
  if(viewportChanged!=null)viewportChanged.accept(viewport);
 }
 private static BasicRouteMapProjection.Geo geo(RouteMapReadModel.Point p){
  return new BasicRouteMapProjection.Geo(p.longitude(),p.latitude());
 }
 private void addRoutePath(List<BasicRouteMapProjection.Pixel> points,boolean approximate,boolean selected){
  if(points.size()<2)return;
  // Render both copies of a seam-crossing trace when a wider view spans the seam.
  for(int copy=-1;copy<=1;copy++){
   double shift=copy*projection.worldWidth();
   double west=Double.POSITIVE_INFINITY,east=Double.NEGATIVE_INFINITY;
   for(var p:points){west=Math.min(west,p.x()+shift);east=Math.max(east,p.x()+shift);}
   if(west>getWidth()||east<0)continue;
   var routePath=new Path();var first=points.get(0);
   routePath.moveTo((float)(first.x()+shift),(float)first.y());
   for(int i=1;i<points.size();i++){var p=points.get(i);routePath.lineTo((float)(p.x()+shift),(float)p.y());}
   strokes.add(new Stroke(routePath,approximate,selected));
  }
 }
 private void rebuildTerrain(){
  terrain.clear();if(projection==null)return;
  int width=getWidth(),height=getHeight();
  for(var boundary:outlines){
   if(projection.project(0,boundary.south()).y()<0||projection.project(0,boundary.north()).y()>height)continue;
   double mid=(boundary.west()+boundary.east())/2;
   double nearest=BasicRouteMapProjection.wrap(mid,projection.centreLongitude())-mid;
   for(int copy=-1;copy<=1;copy++){
    double shift=nearest+360*copy;
    if(projection.project(boundary.west()+shift,0).x()>width||projection.project(boundary.east()+shift,0).x()<0)continue;
    var path=new Path();path.setFillType(Path.FillType.EVEN_ODD);
    for(var ring:boundary.rings()){
     var first=ring.get(0);var p=projection.project(first.longitude()+shift,first.latitude());
     path.moveTo((float)p.x(),(float)p.y());
     for(int i=1;i<ring.size();i++){var next=ring.get(i);p=projection.project(next.longitude()+shift,next.latitude());path.lineTo((float)p.x(),(float)p.y());}
     path.close();
    }
    terrain.add(path);
   }
  }
 }
 private void prepareLabels(){
  labels.clear();
  text.setTextSize(dp(10));text.setTextAlign(Paint.Align.CENTER);
  for(var entry:cityLabels.entrySet()){
   var at=onScreen(entry.getKey());
   if(at.x()<0||at.x()>getWidth()||at.y()<0||at.y()>getHeight())continue;
   String name=TextUtils.ellipsize(entry.getValue(),text,dp(98),TextUtils.TruncateAt.END).toString();
   float extent=text.measureText(name)/2+dp(6),x=(float)at.x(),y=(float)at.y();
   if(x-extent<dp(4)||x+extent>getWidth()-dp(4))continue;
   for(int side=-1;side<=1;side+=2){
    float middle=y+side*dp(24);
    var box=new RectF(x-extent,middle-dp(9),x+extent,middle+dp(9));
    if(box.top<dp(4)||box.bottom>getHeight()-dp(5)||overlapsAnother(box))continue;
    labels.add(new Label(box,name));break;
   }
  }
 }
 private boolean overlapsAnother(RectF box){
  for(var label:labels)if(RectF.intersects(label.rectangle(),box))return true;
  for(var stop:stops)if(overlaps(box,onScreen(stop.where()),dp(12)))return true;
  for(var transfer:transfers)if(overlaps(box,onScreen(transfer.where()),dp(21)))return true;
  return false;
 }
 private static boolean overlaps(RectF box,BasicRouteMapProjection.Pixel where,float radius){
  return where.x()+radius>box.left&&where.x()-radius<box.right&&where.y()+radius>box.top&&where.y()-radius<box.bottom;
 }

 @Override protected void onDraw(Canvas canvas){
  canvas.drawColor(SEA);
  // Zoom only within the base extent, so the existing base paths are always enough.
  // Markers and hit areas below stay fixed in screen pixels.
  int layer=canvas.save();float zoom=(float)viewport.zoom();
  canvas.translate((float)viewport.translateX(getWidth()),(float)viewport.translateY(getHeight()));
  canvas.scale(zoom,zoom);
  fill.setColor(LAND);border.setColor(EDGE);border.setStrokeWidth(dp(1)/zoom);border.setPathEffect(null);
  for(var path:terrain)canvas.drawPath(path,fill);
  for(var path:terrain)canvas.drawPath(path,border);
  for(var stroke:strokes)if(!stroke.selected())drawStroke(canvas,stroke);
  for(var stroke:strokes)if(stroke.selected())drawStroke(canvas,stroke);
  if(route==null&&exampleFrame.routeVisible()&&revealFraction>0f){
   Path shown=exampleTrack;
   if(revealFraction<1f){
    visibleTrack.reset();exampleMeasure.getSegment(0f,exampleMeasure.getLength()*revealFraction,visibleTrack,true);shown=visibleTrack;
   }
   drawStroke(canvas,shown,false,false);
  }
  canvas.restoreToCount(layer);
  for(var stop:stops){
   var where=onScreen(stop.where());float x=(float)where.x(),y=(float)where.y();
   boolean selected=stop.exampleIndex()>=0&&stop.exampleIndex()==exampleFrame.selectedIndex();
   if(selected){fill.setColor(0x38d01866);canvas.drawCircle(x,y,dp(16),fill);}
   fill.setColor(PlannerActivity.WHITE);canvas.drawCircle(x,y,dp(selected?13:11),fill);
   fill.setColor(selected?PlannerActivity.NAVY:SIGNAL);canvas.drawCircle(x,y,dp(selected?10:9),fill);
   drawText(canvas,stop.label(),x,y,PlannerActivity.WHITE);
  }
  for(var label:labels){
   var box=label.rectangle();fill.setColor(PlannerActivity.WHITE);border.setColor(PlannerActivity.LINE);border.setStrokeWidth(dp(1));
   canvas.drawRoundRect(box,dp(5),dp(5),fill);canvas.drawRoundRect(box,dp(5),dp(5),border);
   drawText(canvas,label.label(),box.centerX(),box.centerY(),PlannerActivity.NAVY);
  }
  for(var transfer:transfers)if(!transfer.selected())drawTransfer(canvas,transfer);
  for(var transfer:transfers)if(transfer.selected())drawTransfer(canvas,transfer);
 }
 private void drawStroke(Canvas canvas,Stroke stroke){drawStroke(canvas,stroke.path(),stroke.approximate(),stroke.selected());}
 private void drawStroke(Canvas canvas,Path path,boolean approximate,boolean selected){
  boolean dimmed=selectedLegId!=null&&!selected;
  border.setPathEffect(approximate?estimate:null);
  border.setStrokeWidth((float)(dp(selected?7:6)/viewport.zoom()));border.setColor(dimmed?0xc9ffffff:PlannerActivity.WHITE);
  canvas.drawPath(path,border);
  border.setStrokeWidth((float)(dp(selected?4:3)/viewport.zoom()));border.setColor(dimmed?0x70d01866:SIGNAL);
  canvas.drawPath(path,border);border.setPathEffect(null);
 }
 private void drawTransfer(Canvas canvas,Transfer transfer){
  var where=onScreen(transfer.where());float x=(float)where.x(),y=(float)where.y(),half=dp(17);
  var area=new RectF(x-half,y-half,x+half,y+half);
  fill.setColor(transfer.selected()?PlannerActivity.WHITE:MARKER_BG);
  border.setColor(transfer.selected()?SIGNAL:PlannerActivity.LINE);border.setStrokeWidth(dp(1));
  canvas.drawRoundRect(area,dp(11),dp(11),fill);canvas.drawRoundRect(area,dp(11),dp(11),border);
  var bitmap=icons.get(transfer.graphic());
  if(bitmap!=null){
   float icon=dp(9);area.set(x-icon,y-icon,x+icon,y+icon);
   canvas.drawBitmap(bitmap,null,area,glyph);
  }
 }
 private void drawText(Canvas canvas,String value,float x,float y,int color){
  text.setTextSize(dp(10));text.setTextAlign(Paint.Align.CENTER);text.setColor(color);
  canvas.drawText(value,x,y-(text.descent()+text.ascent())/2,text);
 }
 private Transfer transferAt(float x,float y){
  Transfer candidate=null;double distance=hitRadiusSquared;
  for(var leg:transfers){
   var where=onScreen(leg.where());
   if(where.x()<0||where.y()<0||where.x()>getWidth()||where.y()>getHeight())continue;
   double dx=x-where.x(),dy=y-where.y(),squared=dx*dx+dy*dy;
   if(squared<distance || squared==distance&&leg.selected()){distance=squared;candidate=leg;}
  }
  return candidate;
 }

 private Pin exampleAt(float x,float y){
  if(route!=null||onExampleStop==null)return null;
  Pin best=null;double distance=hitRadiusSquared;
  for(var stop:stops){
   var at=onScreen(stop.where());
   if(at.x()<0||at.y()<0||at.x()>getWidth()||at.y()>getHeight())continue;
   double dx=x-at.x(),dy=y-at.y(),d=dx*dx+dy*dy;
   if(d<distance||d==distance&&stop.exampleIndex()==exampleFrame.selectedIndex()){distance=d;best=stop;}
  }
  return best;
 }
 @Override public boolean onTouchEvent(MotionEvent event){
  if(projection==null)return false;
  pinch.onTouchEvent(event);
  float x=event.getX(),y=event.getY();
  switch(event.getActionMasked()){
   case MotionEvent.ACTION_DOWN->{
    touch.start(x,y);down=transferAt(x,y);downExample=exampleAt(x,y);pointer=event.getPointerId(0);lastX=x;lastY=y;
    if(viewport.canZoomOut())holdScroll(true);return true;
   }
   case MotionEvent.ACTION_MOVE->{
    int index=event.findPointerIndex(pointer);
    if(index<0||event.getPointerCount()!=1||pinch.isInProgress())return true;
    x=event.getX(index);y=event.getY(index);
    if(touch.drag(x,y)){
     down=null;downExample=null;
     if(viewport.canZoomOut()){
      float dx=x-lastX,dy=y-lastY;
      boolean yield=MapTouchIntent.yieldVertical(dx,dy,viewport.canPan(0,dy,getWidth(),getHeight()));
      holdScroll(!yield);
      if(!yield)applyViewport(viewport.panBy(dx,dy,getWidth(),getHeight()));
     }
    }
    lastX=x;lastY=y;return true;
   }
   case MotionEvent.ACTION_UP->{
    touch.drag(x,y);
    Transfer at=touch.canTap()?transferAt(x,y):null;
    if(down!=null&&at==down){clicked=at;performClick();}
    else if(downExample!=null&&touch.canTap()&&exampleAt(x,y)==downExample){clickedExample=downExample;performClick();}
    touch.end();pointer=-1;down=null;downExample=null;holdScroll(false);return true;
   }
   case MotionEvent.ACTION_CANCEL->{touch.end();pointer=-1;down=null;downExample=null;holdScroll(false);return true;}
   case MotionEvent.ACTION_POINTER_DOWN->{touch.cancelTap();down=null;downExample=null;holdScroll(true);return true;}
   case MotionEvent.ACTION_POINTER_UP->{
    touch.cancelTap();down=null;downExample=null;int next=event.getActionIndex()==0?1:0;
    pointer=event.getPointerId(next);lastX=event.getX(next);lastY=event.getY(next);return true;
   }
   default->{return true;}
  }
 }
 @Override public boolean performClick(){
  super.performClick();Transfer marker=clicked;clicked=null;Pin example=clickedExample;clickedExample=null;
  if(example!=null&&onExampleStop!=null){onExampleStop.accept(example.exampleIndex());return true;}
  if(marker==null||onLegSelected==null)return false;
  onLegSelected.accept(marker.id());return true;
 }
}
