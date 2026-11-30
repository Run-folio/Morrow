package com.morrovia.android;

import static com.morrovia.android.PlannerActivity.*;
import android.content.res.ColorStateList;
import android.graphics.drawable.GradientDrawable;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import java.util.function.Consumer;

/** Shared saved-trip navigation, rendered above the actual Android system navigation inset. */
final class TripDock {
 private static final int SIGNAL=0xffd01866;
 private static final int TOUCH=48;
 private TripDock(){}

 static LinearLayout bar(PlannerActivity a,WorkspaceNav.Tab selected,Consumer<WorkspaceNav.Tab> navigate){
  var shell=a.stack();shell.setBackgroundColor(PAPER);
  divider(a,shell);a.gap(shell,4);
  var row=a.row();row.setBaselineAligned(false);a.put(shell,row,-2);
  for(var tab:WorkspaceNav.Tab.values()){
   boolean active=selected==tab;int color=active?SIGNAL:NAVY;
   var cell=a.stack();cell.setGravity(Gravity.TOP|Gravity.CENTER_HORIZONTAL);cell.setMinimumHeight(a.dp(62));
   a.padding(cell,0,7,4);cell.setSelected(active);cell.setStateDescription(active?"Selected":null);
   activate(a,cell,tab.label,navigate==null?null:()->navigate.accept(tab));
   icon(a,cell,tab.icon,20,color);a.gap(cell,7);
   var label=a.navigationLabel(tab.label,color,active);label.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
   a.put(cell,label,-2);a.gap(cell,6);
   View marker=new View(a);marker.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
   if(active)marker.setBackground(a.shape(SIGNAL,0,2));
   a.small(cell,marker,40,3);
   row.addView(cell,new LinearLayout.LayoutParams(0,-1,1));
  }
  a.gap(shell,6);return shell;
 }

 static View more(PlannerActivity a,Runnable close,Runnable stays,Runnable title,Runnable trips){
  var overlay=new FrameLayout(a);
  View outside=new View(a);outside.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);outside.setOnClickListener(v->close.run());
  overlay.addView(outside,new FrameLayout.LayoutParams(-1,-1));

  var scroller=new ScrollView(a){
   @Override protected void onMeasure(int widthSpec,int heightSpec){
    // Keep the sheet compact, letting its actions scroll at large display and text sizes.
    int parent=View.MeasureSpec.getSize(heightSpec);
    super.onMeasure(widthSpec,View.MeasureSpec.makeMeasureSpec(Math.min(parent,Math.max(a.dp(100),parent/2)),View.MeasureSpec.AT_MOST));
   }
  };
  // FrameLayout passes AT_MOST with the actual available height for this bottom wrap-content view.
  scroller.setAccessibilityPaneTitle("More");scroller.setClickable(true);scroller.setClipToOutline(true);
  GradientDrawable sheet=a.shape(WHITE,LINE,0);float r=a.dp(24);
  sheet.setCornerRadii(new float[]{r,r,r,r,0,0,0,0});scroller.setBackground(sheet);
  var inner=a.stack();a.padding(inner,20,10,20);scroller.addView(inner,new FrameLayout.LayoutParams(-1,-2));
  overlay.addView(scroller,new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM));

  var heading=a.row();var label=a.text("More",23,NAVY,true);label.setAccessibilityHeading(true);a.stretch(heading,label);
  var exit=a.row();exit.setGravity(Gravity.CENTER);activate(a,exit,"Close More",close);icon(a,exit,"close",18,NAVY);
  a.small(heading,exit,TOUCH,TOUCH);a.put(inner,heading,-2);a.gap(inner,14);
  row(a,inner,"Edit trip title","edit",title);
  row(a,inner,"Stays","stays",stays);
  row(a,inner,"My Trips","users",trips);
  return overlay;
 }

 private static void row(PlannerActivity a,LinearLayout parent,String label,String icon,Runnable tap){
  if(tap==null)return;
  divider(a,parent);
  var row=a.row();row.setMinimumHeight(a.dp(TOUCH));a.padding(row,6,7,7);activate(a,row,label,tap);
  icon(a,row,icon,18,NAVY);
  var text=a.text(label,14,NAVY,true);text.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
  var p=new LinearLayout.LayoutParams(0,-2,1);p.setMarginStart(a.dp(12));row.addView(text,p);
  icon(a,row,"next",15,NAVY);a.put(parent,row,-2);
 }

 private static void activate(PlannerActivity a,View target,String label,Runnable tap){
  target.setContentDescription(label);
  target.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
  target.setAccessibilityDelegate(new View.AccessibilityDelegate(){
   @Override public void onInitializeAccessibilityNodeInfo(View host,AccessibilityNodeInfo info){
    super.onInitializeAccessibilityNodeInfo(host,info);info.setClassName(Button.class.getName());
   }
  });
  target.setEnabled(tap!=null);
  if(tap!=null){
   target.setForeground(new RippleDrawable(ColorStateList.valueOf(0x203025ce),null,a.shape(WHITE,0,6)));
   a.listen(target,tap);
  }
 }
 private static void icon(PlannerActivity a,LinearLayout row,String file,int dimension,int color){
  var icon=a.asset("workspace/"+file+".png");icon.setScaleType(ImageView.ScaleType.FIT_CENTER);icon.setColorFilter(color);
  a.small(row,icon,dimension,dimension);
 }
 private static void divider(PlannerActivity a,LinearLayout layout){
  var line=new View(a);line.setBackgroundColor(LINE);a.put(layout,line,1);
 }
}
