package com.morrovia.android;

import android.content.res.ColorStateList;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.Locale;

/** Current saved lodging only. A recorded detail or reference is not provider availability or proof of booking. */
final class StaysPanel {
 private static final int NAVY=PlannerActivity.NAVY, INK=PlannerActivity.INK_SOFT, LINE=PlannerActivity.LINE, WHITE=PlannerActivity.WHITE;
 private static final int LILAC=0xfff2f0ff;
 private static final DateTimeFormatter DATE=DateTimeFormatter.ofPattern("d MMM uuuu",Locale.UK);
 private final PlannerActivity a;
 private final OverviewPanel chrome;
 private StaysReadModel current;
 private MorroviaApi.Session session;
 private String selectedId;
 private long screen;
 StaysPanel(PlannerActivity a,OverviewPanel chrome){this.a=a;this.chrome=chrome;}

 void clear(){++screen;session=null;current=null;selectedId=null;}
 void show(String title,StaysReadModel model,String status,Runnable retry,Runnable back,String preferredStop,String selectionStatus,
           java.util.function.Consumer<StaysReadModel.Stop> browse,Runnable retrySave,Runnable discard){
  var verified=a.activeSession();
  if(verified==null||a.isDestroyed()){clear();a.initialise("owner-private");return;}
  boolean same=verified==session&&model!=null&&current!=null&&model.tripId().equals(current.tripId())&&model.revision().equals(current.revision());
  if(!same)clear();
  current=model;session=verified;long epoch=++screen;
  a.initialise("owner-stays",chrome.header("Stays",title,back,"Back to saved trip"));
  var body=a.body;
  if(selectionStatus!=null&&!selectionStatus.isBlank()){
   var info=a.text(selectionStatus,14,NAVY,true);info.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);a.put(body,info,-2);a.gap(body,8);
  }
  if(retrySave!=null){a.put(body,a.btn("Retry planned stay save",false,retrySave),-2);a.gap(body,6);}
  if(discard!=null){a.put(body,a.btn("Remove local stay draft",false,discard),-2);a.gap(body,14);}
  if(model==null){
   var label=a.text(status==null||status.isBlank()?"Stays couldn’t be loaded.":status,14,INK,false);
   label.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);a.put(body,label,-2);
   if(retry!=null){a.gap(body,12);a.put(body,a.btn("Refresh trip",false,()->{if(active(body,verified,epoch))retry.run();}),-2);}
   return;
  }
  var stops=new LinkedHashMap<String,StaysReadModel.Stop>();
  for(var stop:model.stops())stops.put(stop.id(),stop);
  if(model.unmatchedStayCount()>0){
   var notice=a.stack();notice.setBackground(a.shape(LILAC,LINE,12));a.padding(notice,12,11,11);
   int n=model.unmatchedStayCount();
   String text=n==1?"One saved stay doesn’t match the current overnight stops.":n+" saved stays don’t match the current overnight stops.";
   a.put(notice,a.text(text,13,INK,true),-2);a.put(body,notice,-2);a.gap(body,16);
  }
  heading(body,"Overnight stops",19);
  if(stops.isEmpty()){
   a.gap(body,8);a.put(body,a.text("This trip has no saved overnight stops.",14,INK,false),-2);return;
  }
  if(stops.containsKey(preferredStop))selectedId=preferredStop;
  if(!stops.containsKey(selectedId))selectedId=model.stops().get(0).id();
  a.gap(body,12);
  var strip=new HorizontalScrollView(a);
  strip.setHorizontalScrollBarEnabled(false);strip.setClipToPadding(false);
  var row=a.row();row.setGravity(Gravity.TOP);
  strip.addView(row,new FrameLayout.LayoutParams(-2,-2));a.put(body,strip,-2);
  a.gap(body,22);
  var content=a.stack();content.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);a.put(body,content,-2);
  var cards=new LinkedHashMap<String,StopCard>();
  Runnable refresh=()->{
   var exact=stops.get(selectedId);
   if(!active(body,verified,epoch)||exact==null)return;
   for(var card:cards.values())card.mark(card.stop.id().equals(selectedId));
   content.removeAllViews();showStop(content,exact);
   if(browse!=null&&exact.checkIn()!=null&&exact.checkOut()!=null){
    a.gap(content,14);a.put(content,a.btn("Compare mapped stays",false,()->{if(active(body,verified,epoch)&&exact.id().equals(selectedId))browse.accept(exact);}),-2);
   }
  };
  int cardWidth=a.getResources().getConfiguration().fontScale>=1.3f?194:156;
  for(var stop:model.stops()){
   var card=new StopCard(stop,()->{
    if(!active(body,verified,epoch))return;
    selectedId=stop.id();refresh.run();
   });
   cards.put(stop.id(),card);
   var place=new LinearLayout.LayoutParams(a.dp(cardWidth),-2);
   if(row.getChildCount()>0)place.setMarginStart(a.dp(8));row.addView(card.surface,place);
  }
  refresh.run();
  var selected=cards.get(selectedId);
  if(selected!=null&&selected.stop!=model.stops().get(0))strip.post(()->{
   if(active(body,verified,epoch))strip.scrollTo(selected.surface.getLeft(),0);
  });
 }
 private boolean active(LinearLayout body,MorroviaApi.Session owner,long epoch){
  return screen==epoch&&a.body==body&&a.activeSession()==owner&&!a.isDestroyed();
 }
 private final class StopCard {
  final StaysReadModel.Stop stop;
  final LinearLayout surface=a.stack();
  StopCard(StaysReadModel.Stop stop,Runnable click){
   this.stop=stop;
   a.padding(surface,11,11,11);surface.setMinimumHeight(a.dp(78));
   a.put(surface,a.text("Stop "+stop.order(),11,INK,false),-2);a.gap(surface,5);a.put(surface,a.text(stop.name(),15,NAVY,true),-2);
   a.gap(surface,5);a.put(surface,a.text(range(stop),12,INK,false),-2);
   if(stop.nights()!=null){a.gap(surface,4);a.put(surface,a.text(nights(stop.nights()),11,INK,false),-2);}
   hideChildren(surface);surface.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
   surface.setContentDescription("Stop "+stop.order()+", "+stop.name()+", "+range(stop)+(stop.nights()==null?"":", "+nights(stop.nights())));
   surface.setAccessibilityDelegate(new View.AccessibilityDelegate(){
    @Override public void onInitializeAccessibilityNodeInfo(View host,AccessibilityNodeInfo info){
     super.onInitializeAccessibilityNodeInfo(host,info);info.setClassName(Button.class.getName());
    }
   });
   a.listen(surface,click);
  }
  void mark(boolean selected){
   surface.setSelected(selected);surface.setStateDescription(selected?"Selected":"Not selected");
   surface.setBackground(new RippleDrawable(ColorStateList.valueOf(0x2b3025ce),a.shape(selected?LILAC:WHITE,selected?NAVY:LINE,12),null));
  }
 }
 private void showStop(LinearLayout target,StaysReadModel.Stop stop){
  heading(target,stop.name(),25);
  a.gap(target,10);
  var dateBlock=a.stack();dateBlock.setBackground(a.shape(WHITE,LINE,12));a.padding(dateBlock,13,12,12);
  var dates=a.getResources().getConfiguration().fontScale>=1.3f?a.stack():a.row();
  var arrival=dateCell("Check-in",stop.checkIn());var departure=dateCell("Check-out",stop.checkOut());
  if(dates.getOrientation()==LinearLayout.VERTICAL){
   a.put(dates,arrival,-2);a.gap(dates,10);a.put(dates,departure,-2);
  }else{a.stretch(dates,arrival);a.stretch(dates,departure);}
  a.put(dateBlock,dates,-2);
  if(stop.nights()!=null){a.gap(dateBlock,10);a.put(dateBlock,a.text(nights(stop.nights()),12,INK,false),-2);}
  a.put(target,dateBlock,-2);
  var stay=stop.stay();
  if(stop.needsReview()&&(stay==null||!stay.dateNeedsReview())){
   a.gap(target,8);a.put(target,a.text("Check the dates and stay details for this stop.",13,INK,true),-2);
  }
  a.gap(target,18);
  var card=a.row();card.setGravity(Gravity.TOP);card.setBackground(a.shape(WHITE,LINE,12));a.padding(card,14,13,13);
  var bed=new ImageView(a);int icon=a.getResources().getIdentifier("stays_bed","drawable",a.getPackageName());
  if(icon!=0)bed.setImageResource(icon);
  bed.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);a.small(card,bed,18,18);
  var block=a.stack();
  var span=new LinearLayout.LayoutParams(0,-2,1);span.setMarginStart(a.dp(10));card.addView(block,span);
  if(stay==null){
   a.put(block,a.text("No stay selected",15,NAVY,true),-2);
  }else{
   a.put(block,a.text(stay.name(),15,NAVY,true),-2);
   a.gap(block,5);
   a.put(block,a.text(stay.recordedBookingDetails()?"Booking details recorded":"Selected · no booking details recorded",13,INK,false),-2);
   if(stay.location()!=null){a.gap(block,5);a.put(block,a.text(stay.location(),13,INK,false),-2);}
   if(stay.dateNeedsReview()){a.gap(block,7);a.put(block,a.text("Saved stay dates need review.",13,INK,true),-2);}
  }
  a.put(target,card,-2);
  if(stop.savedReferenceCount()>0){
   a.gap(target,12);var count=a.stack();count.setBackground(a.shape(WHITE,LINE,12));a.padding(count,13,11,11);
   a.put(count,a.text("Saved stay references",14,NAVY,true),-2);a.gap(count,5);
   a.put(count,a.text(stop.savedReferenceCount()+(stop.savedReferenceCount()==1?" saved reference":" saved references")+" · not booking details",12,INK,false),-2);
   a.put(target,count,-2);
  }
  a.gap(target,14);a.put(target,a.text("Live prices and availability aren’t checked here.",12,INK,false),-2);
 }
 private LinearLayout dateCell(String title,String date){
  var cell=a.stack();a.put(cell,a.text(title,12,INK,false),-2);a.gap(cell,5);
  a.put(cell,a.text(date==null?"To confirm":day(date),14,NAVY,true),-2);return cell;
 }
 private void heading(LinearLayout parent,String title,int size){
  var h=a.text(title,size,NAVY,true);h.setAccessibilityHeading(true);a.put(parent,h,-2);
 }
 private void hideChildren(LinearLayout host){
  for(int i=0;i<host.getChildCount();i++)host.getChildAt(i).setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
 }
 private static String range(StaysReadModel.Stop stop){
  if(stop.checkIn()==null||stop.checkOut()==null)return "Dates to confirm";
  var in=LocalDate.parse(stop.checkIn());var out=LocalDate.parse(stop.checkOut());
  var shortDate=DateTimeFormatter.ofPattern(in.getYear()==out.getYear()?"d MMM":"d MMM uuuu",Locale.UK);
  return shortDate.format(in)+" – "+shortDate.format(out);
 }
 private static String day(String date){return DATE.format(LocalDate.parse(date));}
 private static String nights(int count){return count+(count==1?" night":" nights");}
}
