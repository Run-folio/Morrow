package com.morrovia.android;

import android.content.res.ColorStateList;
import android.text.TextUtils;
import android.view.Gravity;
import android.view.View;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ProgressBar;
import android.widget.TextView;

/** A route and progress summary for the same validated saved trip. No sample media or providers. */
final class OverviewPanel {
 private static final int LILAC=0xfff2f0ff;
 private final PlannerActivity a;
 OverviewPanel(PlannerActivity a){this.a=a;}
 View header(String screen,String title,Runnable back,String backLabel){
  LinearLayout chrome=a.stack(),top=a.row(),heading=a.stack();
  a.padding(top,20,12,12);
  var mark=a.asset("transport/app-mark.png");mark.setScaleType(ImageView.ScaleType.CENTER_CROP);a.small(top,mark,32,32);
  var span=new LinearLayout.LayoutParams(0,-2,1);span.setMarginStart(a.dp(13));span.setMarginEnd(a.dp(13));top.addView(heading,span);
  heading(heading,screen,25);a.gap(heading,2);
  var subtitle=a.text(title,12,PlannerActivity.INK_SOFT,false);subtitle.setMaxLines(2);subtitle.setEllipsize(TextUtils.TruncateAt.END);subtitle.setContentDescription(title);a.put(heading,subtitle,-2);
  a.small(top,a.compactBtn("‹",backLabel,back),44,44);a.put(chrome,top,-2);
  var line=new View(a);line.setBackgroundColor(PlannerActivity.LINE);a.put(chrome,line,1);
  return chrome;
 }
 void show(LinearLayout parent,OverviewReadModel data,Runnable itinerary,Runnable transport,Runnable stays){
  a.put(parent,a.text(data.dateSummary(),15,PlannerActivity.NAVY,true),-2);a.gap(parent,8);
  a.put(parent,a.text(data.stopSummary(),13,PlannerActivity.INK_SOFT,false),-2);a.gap(parent,24);
  heading(parent,"Your route",23);a.gap(parent,10);
  if(data.route().isEmpty())a.put(parent,a.text("Route stops to confirm",13,PlannerActivity.INK_SOFT,false),-2);
  else{
   LinearLayout strip=scrollRow(parent);
   for(var stop:data.route()){
    var card=a.stack();a.padding(card,10,12,12);card.setMinimumHeight(a.dp(70));card.setBackground(a.shape(PlannerActivity.NAVY,0,12));
    a.put(card,a.text(stop.name(),14,PlannerActivity.WHITE,true),-2);a.gap(card,4);
    a.put(card,a.text(stop.nights(),12,PlannerActivity.WHITE,false),-2);place(strip,card,126);
   }
  }
  a.gap(parent,23);heading(parent,"Trip progress",21);a.gap(parent,10);
  LinearLayout tiles=scrollRow(parent);
  tile(tiles,"Days","days",data.days(),data.days().caption("days shaped","Confirm trip dates"),"Open itinerary",itinerary);
  tile(tiles,"Stays","stays",data.stays(),Integer.valueOf(0).equals(data.stays().total())?"No overnight stays":data.stays().caption("stays selected","Confirm overnight stops"),"Review stays",stays);
  tile(tiles,"Transport","transport",data.transport(),Integer.valueOf(0).equals(data.transport().total())?"No transfers":data.transport().caption("bookings recorded","Transfers to confirm"),"Review transfers",transport);
  a.gap(parent,22);
 }
 private void heading(LinearLayout parent,String value,int size){
  var text=a.text(value,size,PlannerActivity.NAVY,true);text.setAccessibilityHeading(true);a.put(parent,text,-2);
 }
 private LinearLayout scrollRow(LinearLayout parent){
  var scroll=new HorizontalScrollView(a);scroll.setHorizontalScrollBarEnabled(false);scroll.setClipToPadding(false);
  var row=a.row();row.setGravity(Gravity.TOP);scroll.addView(row,new android.widget.FrameLayout.LayoutParams(-2,-2));a.put(parent,scroll,-2);
  return row;
 }
 private void place(LinearLayout row,LinearLayout card,int width){
  var params=new LinearLayout.LayoutParams(a.dp(width),-2);
  if(row.getChildCount()>0)params.setMarginStart(a.dp(6));
  row.addView(card,params);
 }
 private void tile(LinearLayout row,String name,String asset,OverviewReadModel.Progress count,String caption,String actionLabel,Runnable action){
  var card=a.stack();card.setMinimumHeight(a.dp(123));card.setBackground(a.shape(PlannerActivity.WHITE,PlannerActivity.LINE,12));a.padding(card,10,10,10);
  var icon=a.asset("overview/"+asset+".png");icon.setScaleType(ImageView.ScaleType.FIT_CENTER);
  var halo=new android.widget.FrameLayout(a);halo.setBackground(a.shape(LILAC,0,15));halo.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
  halo.addView(icon,new android.widget.FrameLayout.LayoutParams(a.dp(18),a.dp(18),Gravity.CENTER));a.small(card,halo,30,30);a.gap(card,7);
  a.put(card,a.text(name,14,PlannerActivity.NAVY,true),-2);a.gap(card,4);a.put(card,a.text(caption,12,PlannerActivity.INK_SOFT,false),-2);
  if(count.percent()>=0){
   var bar=new ProgressBar(a,null,android.R.attr.progressBarStyleHorizontal);
   bar.setMax(100);bar.setProgress(count.percent());bar.setProgressTintList(ColorStateList.valueOf(PlannerActivity.ACTION));bar.setProgressBackgroundTintList(ColorStateList.valueOf(LILAC));bar.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
   a.gap(card,6);a.put(card,bar,5);
  }
  if(action!=null){a.gap(card,8);a.put(card,a.btn(actionLabel,false,action),-2);}
  place(row,card,112);
 }
}
