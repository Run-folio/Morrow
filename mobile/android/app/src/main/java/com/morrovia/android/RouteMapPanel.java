package com.morrovia.android;

import android.app.AlertDialog;
import android.content.res.ColorStateList;
import android.graphics.drawable.RippleDrawable;
import android.graphics.Rect;
import android.view.Gravity;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.ImageButton;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import java.util.ArrayList;
import java.util.List;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.function.Consumer;

/** Shows one current, owner-scoped route snapshot. All transfer actions refer to saved leg IDs. */
final class RouteMapPanel {
 private static final String WHOLE="route-map:whole", STOPS="route-map:stops", DETAILS="route-map:details", LEG="route-map:leg:";
 private final PlannerActivity a;
 private final OverviewPanel chrome;
 private RouteMapInteraction.Saved bookmark;
 private BasicRouteMapViewport.View viewport=BasicRouteMapViewport.fitted();
 private AlertDialog moveDialog;
 private String selectedLeg;
 private boolean listOpen;
 private long screen;
 RouteMapPanel(PlannerActivity a,OverviewPanel chrome){this.a=a;this.chrome=chrome;}

 void clear(){detach();bookmark=null;}
 void detach(){
  ++screen;if(moveDialog!=null){moveDialog.dismiss();moveDialog=null;}
  selectedLeg=null;listOpen=false;viewport=BasicRouteMapViewport.fitted();
 }
 void retainAfterConfirmedMark(String owner,String trip,String revision,MobileTransportMark.Scope mark){
  var scope=new RouteMapInteraction.Scope(owner,trip,revision);
  var leg=new RouteMapInteraction.Leg(mark.legId(),mark.fromEndpointId(),mark.toEndpointId(),mark.mode(),mark.departureDate());
  var carried=RouteMapInteraction.carryConfirmedLeg(bookmark,scope,leg);
  if(carried!=null)bookmark=carried;
 }

 void show(String title,RouteMapReadModel model,String status,Runnable retry,Runnable back,Consumer<String> openTransport){
  var session=a.activeSession();
  if(session==null){clear();a.initialise("owner-private");return;}
  detach();long epoch=screen;
  a.initialise("owner-route-map",chrome.header("Map",title,back,"Back to Overview"));
  if(model==null){
   var message=a.text(status==null||status.isBlank()?"Route map unavailable.":status,14,PlannerActivity.INK_SOFT,false);
   message.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);a.put(a.body,message,-2);
   if(retry!=null){a.gap(a.body,12);a.put(a.body,a.btn("Refresh trip",false,retry),-2);}
   return;
  }
  var root=a.body;var scroll=root.getParent() instanceof ScrollView view?view:null;
  if(scroll!=null)scroll.setFillViewport(true);
  a.padding(root,0,0,0);
  var top=a.stack();a.put(root,top,-2);
  var map=new FrameLayout(a);a.put(root,map,-2);
  var bottom=a.stack();a.put(root,bottom,-2);
  var transport=new LinkedHashMap<String,TransportReadModel.Leg>();
  for(var row:model.transport().legs())transport.put(row.id(),row);
  var legs=new LinkedHashMap<String,RouteMapReadModel.Leg>();var exact=new LinkedHashMap<String,RouteMapInteraction.Leg>();
  for(var leg:model.legs()){
   var row=transport.get(leg.id());
   if(row==null)continue;
   legs.put(leg.id(),leg);
   exact.put(leg.id(),new RouteMapInteraction.Leg(leg.id(),leg.fromId(),leg.toId(),row.mode(),row.date()));
  }
  var scope=new RouteMapInteraction.Scope(session.ownerId(),model.tripId(),model.revision());
  bookmark=RouteMapInteraction.restore(bookmark,scope,exact.values());
  selectedLeg=bookmark.leg()==null?null:bookmark.leg().id();listOpen=bookmark.stopsOpen();viewport=bookmark.viewport();
  Runnable remember=()->bookmark=new RouteMapInteraction.Saved(scope,selectedLeg==null?null:exact.get(selectedLeg),listOpen,viewport);
  boolean hasCoordinates=model.stops().stream().anyMatch(stop->stop.coordinates()!=null);
  boolean approximate=model.legs().stream().flatMap(leg->leg.paths().stream()).anyMatch(path->"approximate".equals(path.kind()));
  Runnable[] refresh={null};long[] paint={0};String[] focus={selectedLeg==null?null:DETAILS};
  Consumer<String> select=id->{
   if(!inView(epoch,session,root)||id==null||!legs.containsKey(id))return;
   selectedLeg=id;focus[0]=DETAILS;refresh[0].run();
  };
  refresh[0]=()->{
   if(!inView(epoch,session,root))return;
   long drawing=++paint[0];
   remember.run();
   top.removeAllViews();map.removeAllViews();bottom.removeAllViews();
   var active=selectedLeg==null?null:transport.get(selectedLeg);
   if(hasCoordinates){
    var rail=a.row();a.padding(rail,16,6,6);
    var whole=a.btn("Whole route",false,()->{
     if(!inView(epoch,session,root)||paint[0]!=drawing)return;
     selectedLeg=null;listOpen=false;viewport=BasicRouteMapViewport.fitted();focus[0]=WHOLE;refresh[0].run();
    });
    whole.setTag(WHOLE);
    accessibleButton(whole,"Show whole route and reset zoom");
    rail.addView(whole,new LinearLayout.LayoutParams(-2,-2));a.put(top,rail,-2);
    int available=a.getResources().getConfiguration().screenHeightDp;
    int fit=active==null&&!listOpen?Math.max(245,Math.min(580,available-226)):Math.max(185,Math.min(380,available-405));
    map.getLayoutParams().height=a.dp(fit);map.requestLayout();
    var render=new BasicRouteMapView(a,model,selectedLeg,viewport,id->{if(paint[0]==drawing)select.accept(id);});
    map.addView(render,new FrameLayout.LayoutParams(-1,-1));
    var controls=a.row();controls.setGravity(Gravity.END|Gravity.CENTER_VERTICAL);
    controls.setBackground(a.shape(PlannerActivity.WHITE,PlannerActivity.LINE,11));
    var zoomIn=a.compactBtn("+","Zoom in on map",()->{if(inView(epoch,session,root)&&paint[0]==drawing)render.magnify(1.5);});
    var zoomOut=a.compactBtn("−","Zoom out on map",()->{if(inView(epoch,session,root)&&paint[0]==drawing)render.magnify(1.0/1.5);});
    var move=a.btn("Move",false,()->{
     if(inView(epoch,session,root)&&paint[0]==drawing)showDirections(render,()->inView(epoch,session,root)&&paint[0]==drawing);
    });
    accessibleButton(zoomIn,"Zoom in on map");accessibleButton(zoomOut,"Zoom out on map");accessibleButton(move,"Move map");
    a.small(controls,zoomOut,48,48);a.small(controls,zoomIn,48,48);controls.addView(move,new LinearLayout.LayoutParams(-2,-2));
    var controlPos=new FrameLayout.LayoutParams(-2,-2,Gravity.TOP|Gravity.END);
    controlPos.setMargins(a.dp(12),a.dp(10),a.dp(12),0);map.addView(controls,controlPos);
    render.onViewportChanged(changed->{
     if(!inView(epoch,session,root)||paint[0]!=drawing)return;
     viewport=changed;remember.run();
     adjust(zoomIn,changed.canZoomIn());adjust(zoomOut,changed.canZoomOut());
     move.setVisibility(DIRECTIONS.stream().anyMatch(direction->render.canMove(direction.dx(),direction.dy()))?View.VISIBLE:View.GONE);
     int scale=(int)Math.round(changed.zoom()*100);
     zoomIn.setStateDescription("Zoom "+scale+" percent");zoomOut.setStateDescription("Zoom "+scale+" percent");
     boolean fitted=active==null&&changed.isFitted();whole.setSelected(fitted);
     whole.setTextColor(fitted?PlannerActivity.WHITE:PlannerActivity.NAVY);
     whole.setBackground(a.shape(fitted?PlannerActivity.NAVY:PlannerActivity.WHITE,fitted?0:PlannerActivity.LINE,11));
    });
    var credits=a.stack();a.padding(credits,7,4,4);
    credits.setBackground(a.shape(0xfaffffff,PlannerActivity.LINE,8));
    var params=new FrameLayout.LayoutParams(-2,-2,Gravity.END|Gravity.BOTTOM);
    params.setMargins(a.dp(12),a.dp(12),a.dp(12),a.dp(9));map.addView(credits,params);
    var mapCredit=a.text("",10,PlannerActivity.INK_SOFT,true);mapCredit.setVisibility(View.GONE);a.put(credits,mapCredit,-2);
    if(approximate)a.put(credits,a.text("Approximate route shown with dashed lines",10,PlannerActivity.INK_SOFT,false),-2);
    if(model.orsAttribution())a.put(credits,a.text(
      "Road routing © openrouteservice.org by HeiGIT\nRouting data © OpenStreetMap contributors",10,PlannerActivity.INK_SOFT,false),-2);
    if(!approximate&&!model.orsAttribution())credits.setVisibility(View.GONE);
    render.onBasemapReady(ready->{
     if(!inView(epoch,session,root)||render.getParent()!=map)return;
     mapCredit.setText(Boolean.TRUE.equals(ready)?"Basic map · Natural Earth":"Map background unavailable");
     mapCredit.setVisibility(View.VISIBLE);credits.setVisibility(View.VISIBLE);
    });
   }else{
    var empty=a.stack();a.padding(empty,20,22,20);
    a.put(empty,a.text("No saved locations can be shown on the map yet.",14,PlannerActivity.INK_SOFT,false),-2);
    map.getLayoutParams().height=-2;map.addView(empty,new FrameLayout.LayoutParams(-1,-2));map.requestLayout();
   }
   if(active!=null)legSheet(bottom,active,()->{
    if(!inView(epoch,session,root)||paint[0]!=drawing)return;
    focus[0]=listOpen?LEG+selectedLeg:STOPS;selectedLeg=null;refresh[0].run();
   },openTransport==null?null:()->{
    if(inView(epoch,session,root)&&paint[0]==drawing&&active.id().equals(selectedLeg))openTransport.accept(active.id());
   });
   else routeStops(bottom,model,legs,transport,()->{
    if(!inView(epoch,session,root)||paint[0]!=drawing)return;
    listOpen=!listOpen;focus[0]=STOPS;refresh[0].run();
   },id->{if(paint[0]==drawing)select.accept(id);});
   if(focus[0]!=null){
    View target=root.findViewWithTag(focus[0]);focus[0]=null;
    if(target!=null)target.post(()->{
     if(inView(epoch,session,root)&&paint[0]==drawing&&target.isAttachedToWindow())bringIntoFocus(target);
    });
   }
  };
  refresh[0].run();
 }
 private void adjust(View button,boolean available){button.setEnabled(available);button.setAlpha(available?1f:.5f);}
 private record Direction(String label,double dx,double dy){}
 private static final List<Direction> DIRECTIONS=List.of(
   new Direction("North",0,.33),new Direction("East",-.33,0),new Direction("South",0,-.33),new Direction("West",.33,0));
 private void showDirections(BasicRouteMapView map,java.util.function.BooleanSupplier allowed){
  var directions=new ArrayList<Direction>();
  for(var d:DIRECTIONS){
   if(map.canMove(d.dx(),d.dy()))directions.add(d);
  }
  if(directions.isEmpty())return;
  moveDialog=new AlertDialog.Builder(a).setTitle("Move map")
   .setItems(directions.stream().map(Direction::label).toArray(String[]::new),(d,index)->{
    if(allowed.getAsBoolean()){var choice=directions.get(index);map.pan(choice.dx(),choice.dy());}
   }).setNegativeButton("Close",null).create();moveDialog.show();
 }
 private boolean inView(long epoch,MorroviaApi.Session session,LinearLayout parent){
  return !a.isDestroyed()&&epoch==screen&&a.body==parent&&a.activeSession()==session;
 }
 private void bringIntoFocus(View view){
  view.requestFocus();
  view.requestRectangleOnScreen(new Rect(0,0,view.getWidth(),view.getHeight()),false);
  var accessibility=a.getSystemService(AccessibilityManager.class);
  if(accessibility!=null&&accessibility.isTouchExplorationEnabled())
   view.performAccessibilityAction(AccessibilityNodeInfo.ACTION_ACCESSIBILITY_FOCUS,null);
 }
 private void routeStops(LinearLayout container,RouteMapReadModel model,Map<String,RouteMapReadModel.Leg> mapped,
                         Map<String,TransportReadModel.Leg> transport,Runnable toggle,Consumer<String> select){
  var surface=a.stack();surface.setBackgroundColor(PlannerActivity.PAPER);
  var summary=a.row();a.padding(summary,20,12,12);summary.setMinimumHeight(a.dp(58));
  var labels=a.row();
  labels.addView(a.text("Route stops",17,PlannerActivity.NAVY,true),new LinearLayout.LayoutParams(-2,-2));
  String count=count(model.stops().size(),"stop")+" · "+count(transport.size(),"transfer");
  var totals=a.text(count,12,PlannerActivity.INK_SOFT,false);totals.setPadding(a.dp(8),0,a.dp(6),0);a.stretch(labels,totals);
  labels.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);a.stretch(summary,labels);
  var toggleIcon=icon(listOpen?"chevron-up":"chevron-down");a.small(summary,toggleIcon,18,18);
  button(summary,"Route stops, "+count,toggle);summary.setSelected(listOpen);summary.setStateDescription(listOpen?"Expanded":"Collapsed");
  summary.setTag(STOPS);
  a.put(surface,summary,-2);
  if(listOpen){
   var records=a.stack();a.padding(records,20,0,20);
   if(model.stops().isEmpty())a.put(records,a.text("No saved route stops yet.",13,PlannerActivity.INK_SOFT,false),-2);
   int n=0;var occurrence=new LinkedHashMap<String,Integer>();
   for(var stop:model.stops()){
    occurrence.put(stop.id(),++n);
    var row=a.stack();row.setBackground(a.shape(PlannerActivity.WHITE,PlannerActivity.LINE,12));a.padding(row,12,10,10);
    a.put(row,a.text(n+". "+stop.name(),14,PlannerActivity.NAVY,true),-2);
    if(stop.coordinates()==null){a.gap(row,4);a.put(row,a.text("Location to confirm",12,PlannerActivity.INK_SOFT,false),-2);}
    a.gap(records,6);a.put(records,row,-2);
   }
   if(!mapped.isEmpty()){
    a.gap(records,16);var heading=a.text("Transfers on map",15,PlannerActivity.NAVY,true);heading.setAccessibilityHeading(true);a.put(records,heading,-2);
    for(var id:mapped.keySet()){
     var transfer=transport.get(id);var leg=mapped.get(id);
     String label="Stop "+occurrence.get(leg.fromId())+", "+transfer.from()+" to stop "+occurrence.get(leg.toId())+", "+transfer.to();
     var row=a.row();a.padding(row,12,10,10);row.setMinimumHeight(a.dp(48));row.setBackground(a.shape(PlannerActivity.WHITE,PlannerActivity.LINE,12));
     a.small(row,icon(TransportDisplay.graphic(transfer.mode())),19,19);
     var name=a.text(transfer.from()+" → "+transfer.to(),14,PlannerActivity.NAVY,true);name.setPadding(a.dp(10),0,a.dp(6),0);
     name.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);a.stretch(row,name);
     button(row,"Inspect transfer, "+label+(transfer.date()==null?"":", "+TransportDisplay.dateLabel(transfer.date())),()->select.accept(id));
     row.setTag(LEG+id);
     a.gap(records,6);a.put(records,row,-2);
    }
   }
   a.put(surface,records,-2);
  }
  a.put(container,surface,-2);
 }
 private void legSheet(LinearLayout container,TransportReadModel.Leg leg,Runnable close,Runnable open){
  var sheet=a.stack();a.padding(sheet,20,12,18);sheet.setBackground(a.shape(PlannerActivity.WHITE,PlannerActivity.LINE,18));
  sheet.setAccessibilityPaneTitle("Transfer details");
  var top=a.row();var text=a.text(leg.from()+" → "+leg.to(),22,PlannerActivity.NAVY,true);text.setAccessibilityHeading(true);
  text.setFocusable(true);text.setTag(DETAILS);a.stretch(top,text);
  var hide=new ImageButton(a);hide.setImageDrawable(icon("chevron-down").getDrawable());a.padding(hide,13,13,13);
  hide.setScaleType(ImageView.ScaleType.FIT_CENTER);a.listen(hide,close);hide.setContentDescription("Close transfer details");
  hide.setBackground(new RippleDrawable(ColorStateList.valueOf(0x2b3025ce),null,a.shape(PlannerActivity.WHITE,0,11)));
  a.small(top,hide,48,48);a.put(sheet,top,-2);
  a.put(sheet,a.text(TransportDisplay.summary(leg.modeLabel(),leg.timing(),leg.timingState()),14,PlannerActivity.INK_SOFT,false),-2);
  if(leg.timing()!=null&&("planning-estimate".equals(leg.timingState())||"check-timetable".equals(leg.timingState())||"check-service".equals(leg.timingState()))){
   a.gap(sheet,4);
   a.put(sheet,a.text("Planning estimate",12,PlannerActivity.INK_SOFT,false),-2);
  }
  String booking=TransportDisplay.bookingLabel(leg.bookingState());
  if(!booking.isBlank()){a.gap(sheet,7);a.put(sheet,a.text(booking,12,PlannerActivity.NAVY,true),-2);}
  if(open!=null){a.gap(sheet,15);a.put(sheet,a.btn("View transport",false,open),-2);}
  a.put(container,sheet,-2);
 }
 private String count(int n,String one){return n+" "+one+(n==1?"":"s");}
 private ImageView icon(String name){
  var graphic=a.asset("transport/"+name+".png");graphic.setScaleType(ImageView.ScaleType.FIT_CENTER);
  graphic.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);return graphic;
 }
 private void button(View view,String label,Runnable callback){
  accessibleButton(view,label);
  view.setForeground(new RippleDrawable(ColorStateList.valueOf(0x2b3025ce),null,a.shape(PlannerActivity.WHITE,0,12)));
  a.listen(view,callback);
 }
 private void accessibleButton(View view,String label){
  view.setContentDescription(label);view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
  view.setAccessibilityDelegate(new View.AccessibilityDelegate(){
   @Override public void onInitializeAccessibilityNodeInfo(View host,AccessibilityNodeInfo info){
    super.onInitializeAccessibilityNodeInfo(host,info);info.setClassName(Button.class.getName());
   }
  });
 }
}
