package com.morrovia.android;

import android.content.res.ColorStateList;
import android.graphics.drawable.RippleDrawable;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.function.Consumer;

/** Native Transport. A traveller mark records their own external action; it never books. */
final class TransportPanel {
 private static final int LILAC=0xfff2f0ff;
 private final PlannerActivity a;
 private final ArrayList<Card> cards=new ArrayList<>();
 private Card expanded;
 TransportPanel(PlannerActivity a){this.a=a;}

 void clear(){cards.clear();expanded=null;}

 void show(String title,TransportReadModel data,String status,Runnable retry,Runnable back,String focusLegId,String backLabel,
           String markStatus,Runnable retryMark,Runnable discardMark,Consumer<TransportReadModel.Leg> mark){
  clear();
  LinearLayout chrome=a.stack(),top=a.row(),heading=a.stack();
  a.padding(top,20,12,12);
  ImageView logo=a.asset("transport/app-mark.png");logo.setScaleType(ImageView.ScaleType.CENTER_CROP);a.small(top,logo,32,32);
  var gap=a.dp(13);
  LinearLayout.LayoutParams spacing=new LinearLayout.LayoutParams(0,-2,1);
  spacing.setMarginStart(gap);spacing.setMarginEnd(gap);top.addView(heading,spacing);
  TextView head=a.text("Transport",25,PlannerActivity.NAVY,true);head.setAccessibilityHeading(true);a.put(heading,head,-2);
  a.gap(heading,2);
  var subtitle=a.text(title,12,PlannerActivity.INK_SOFT,false);
  subtitle.setMaxLines(2);subtitle.setEllipsize(TextUtils.TruncateAt.END);subtitle.setContentDescription(title);a.put(heading,subtitle,-2);
  var exit=a.compactBtn("‹",backLabel,back);a.small(top,exit,44,44);
  a.put(chrome,top,-2);divide(chrome);
  a.initialise("owner-transport",chrome);
  a.padding(a.body,20,22,22);
  if(!markStatus.isBlank()){
   var notice=a.text(markStatus,14,PlannerActivity.NAVY,true);
   notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);a.put(a.body,notice,-2);a.gap(a.body,10);
  }
  if(retryMark!=null){a.put(a.body,a.btn("Retry booking mark",false,retryMark),-2);a.gap(a.body,6);}
  if(discardMark!=null){a.put(a.body,a.btn("Remove local mark draft",false,discardMark),-2);a.gap(a.body,14);}
  if(data==null){
   TextView info=a.text(status,14,PlannerActivity.INK_SOFT,false);info.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);a.put(a.body,info,-2);
   if(retry!=null){a.gap(a.body,12);a.put(a.body,a.btn("Refresh trip",false,retry),-2);}
   return;
  }
  if(data.unmatchedBookingCount()>0){
   int count=data.unmatchedBookingCount();
   String review=count==1?"A saved booking no longer matches this route.":count+" saved bookings no longer match this route.";
   a.put(a.body,a.text(review,14,PlannerActivity.INK_SOFT,true),-2);a.gap(a.body,14);
  }
  if(data.legs().isEmpty()){
   a.put(a.body,a.text("No connections in this trip yet.",14,PlannerActivity.INK_SOFT,false),-2);return;
  }
  for(var leg:data.legs()){
   if(!cards.isEmpty())a.gap(a.body,14);
   var card=new Card(leg,mark);cards.add(card);a.put(a.body,card.surface,-2);
  }
  if(focusLegId==null){select(cards.get(0));return;}
  for(Card card:cards)if(card.leg.id().equals(focusLegId)){
   select(card);card.surface.post(()->{
    if(expanded==card&&card.surface.isAttachedToWindow())card.summary.requestRectangleOnScreen(new android.graphics.Rect(0,0,card.summary.getWidth(),card.summary.getHeight()));
   });break;
  }
 }

 private void divide(LinearLayout target){
  var divider=new View(a);divider.setBackgroundColor(PlannerActivity.LINE);a.put(target,divider,1);
 }
 private void select(Card choice){
  Card previous=expanded;
  expanded=choice==previous?null:choice;
  if(previous!=null)previous.style(false);
  if(expanded!=null)expanded.style(true);
 }
 private final class Card {
  final TransportReadModel.Leg leg;
  final LinearLayout surface=a.stack(),summary=a.row(),details=a.stack();
  final ImageView chevron=new ImageView(a);
  final TextView chip;
  Card(TransportReadModel.Leg leg,Consumer<TransportReadModel.Leg> mark){
   this.leg=leg;
   a.padding(summary,14,14,14);summary.setGravity(Gravity.TOP);
   summary.setMinimumHeight(a.dp(98));
   String dateText=TransportDisplay.dateLabel(leg.date());
   var date=a.text(dateText,12,PlannerActivity.INK_SOFT,true);
   summary.addView(date,new LinearLayout.LayoutParams(a.dp(60),-2));
   ImageView mode=a.asset("transport/"+TransportDisplay.graphic(leg.mode())+".png");
   mode.setScaleType(ImageView.ScaleType.FIT_CENTER);a.small(summary,mode,18,18);
   LinearLayout body=a.stack();
   var content=new LinearLayout.LayoutParams(0,-2,1);content.setMarginStart(a.dp(12));content.setMarginEnd(a.dp(10));summary.addView(body,content);
   var route=a.text(leg.from()+" → "+leg.to(),14,PlannerActivity.NAVY,true);a.put(body,route,-2);
   a.gap(body,5);
   String timing=TransportDisplay.summary(leg.modeLabel(),leg.timing(),leg.timingState());
   a.put(body,a.text(timing,12,PlannerActivity.INK_SOFT,false),-2);
   String booking=TransportDisplay.bookingLabel(leg.bookingState());
   chip=a.text(booking,11,PlannerActivity.INK_SOFT,true);
   if(!booking.isEmpty()){
    a.gap(body,8);a.padding(chip,8,4,4);body.addView(chip,new LinearLayout.LayoutParams(-2,-2));
   }
   var arrowParams=new LinearLayout.LayoutParams(a.dp(17),a.dp(17));arrowParams.gravity=Gravity.CENTER_VERTICAL;summary.addView(chevron,arrowParams);
   chevron.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
   summary.setContentDescription(dateText+". "+leg.from()+" to "+leg.to()+". "+timing+(booking.isEmpty()?"":". "+booking));
   summary.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
   summary.setAccessibilityDelegate(new View.AccessibilityDelegate(){
    @Override public void onInitializeAccessibilityNodeInfo(View host,AccessibilityNodeInfo info){
     super.onInitializeAccessibilityNodeInfo(host,info);info.setClassName(Button.class.getName());
    }
   });
   date.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
   body.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
   summary.setForeground(new RippleDrawable(ColorStateList.valueOf(0x2b3025ce),null,a.shape(PlannerActivity.WHITE,0,14)));
   a.listen(summary,()->select(this));
   a.put(surface,summary,-2);
   a.padding(details,14,0,16);divide(details);a.gap(details,13);
   a.put(details,a.text(TransportDisplay.details(leg.timingState(),leg.bookingState()),13,PlannerActivity.NAVY,false),-2);
   if(leg.canMark()&&mark!=null){
    a.gap(details,10);
    var action=a.btn("Mark as booked",false,()->mark.accept(leg));
    action.setContentDescription("Mark as booked: "+leg.from()+" to "+leg.to());
    a.put(details,action,-2);
   }
   a.put(surface,details,-2);style(false);
  }
  void style(boolean open){
   surface.setBackground(a.shape(open?LILAC:PlannerActivity.WHITE,PlannerActivity.LINE,14));
   chip.setBackground(a.shape(open?PlannerActivity.WHITE:LILAC,0,9));
   chevron.setImageDrawable(a.asset(open?"transport/chevron-up.png":"transport/chevron-down.png").getDrawable());
   details.setVisibility(open?View.VISIBLE:View.GONE);
   summary.setSelected(open);summary.setStateDescription(open?"Expanded":"Collapsed");
  }
 }
}
