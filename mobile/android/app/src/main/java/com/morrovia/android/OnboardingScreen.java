package com.morrovia.android;

import static com.morrovia.android.PlannerActivity.*;
import android.animation.Animator;
import android.animation.AnimatorListenerAdapter;
import android.animation.ValueAnimator;
import android.graphics.drawable.RippleDrawable;
import android.content.res.ColorStateList;
import android.view.Gravity;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.animation.PathInterpolator;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.function.Consumer;

/** Optional Figma-based teaching sequence. It never receives or edits a TripEditor. */
final class OnboardingScreen {
 private static final int SIGNAL=0xffd01866;
 private static final int PREVIEW_RESIZE_MS=400;
 private static final int[] EXAMPLE_NIGHTS={3,2,3};
 private final PlannerActivity a;
 private final Consumer<Boolean> leave;
 private final TextView heading,subtitle,ctaLabel;
 private final TextView sampleName,sampleNights;
 private final FrameLayout mapFrame;
 private final BasicRouteMapView map;
 private final View preview;
 private final View sampleCard;
 private final ArrayList<View> progress=new ArrayList<>();
 private final ArrayList<TextView> choices=new ArrayList<>();
 private FirstRunFlow.Step step;
 private ValueAnimator resize;
 private int selected=-1;
 private boolean closed;
 OnboardingScreen(PlannerActivity activity,FirstRunFlow.Step initial,int initialStop,Consumer<Boolean> leave){
  this.a=activity;this.leave=leave;
  step=initial;selected=initialStop>=0&&initialStop<TourMapExample.stops().size()?initialStop:-1;
  var mast=a.row();a.padding(mast,20,6,6);
  var brand=a.asset("intro/tour-wordmark.png");brand.setScaleType(ImageView.ScaleType.FIT_CENTER);a.small(mast,brand,119,31);
  // A bare View measured as wrap_content can consume the full available height.
  mast.addView(new View(a),new LinearLayout.LayoutParams(0,0,1f));
  var skip=a.btn("Skip",false,()->close(false));skip.setBackground(a.shape(PAPER,0,9));skip.setTextColor(INK_SOFT);
  asButton(skip,"Skip tour");mast.addView(skip,new LinearLayout.LayoutParams(-2,-2));
  a.initialise("intro",mast);
  a.padding(a.body,0,0,0);
  if(a.body.getParent() instanceof ScrollView scroll)scroll.setFillViewport(true);

  var copy=a.stack();a.padding(copy,20,10,16);a.put(a.body,copy,-2);
  var dots=a.row();dots.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
  for(int i=0;i<FirstRunFlow.Step.values().length;i++){
   var dot=new View(a);var p=new LinearLayout.LayoutParams(a.dp(25),a.dp(4));if(i>0)p.setMarginStart(a.dp(8));
   dots.addView(dot,p);progress.add(dot);
  }
  a.put(copy,dots,-2);a.gap(copy,21);
  heading=a.text("",30,NAVY,true);heading.setAccessibilityHeading(true);a.put(copy,heading,-2);a.gap(copy,9);
  subtitle=a.text("",14,INK_SOFT,false);a.put(copy,subtitle,-2);

  var rail=new HorizontalScrollView(a);rail.setHorizontalScrollBarEnabled(false);rail.setFillViewport(false);
  var filters=a.row();a.padding(filters,16,10,10);
  rail.addView(filters,new FrameLayout.LayoutParams(-2,-2));a.put(a.body,rail,-2);
  addChoice(filters,"Whole route",-1);
  for(int i=0;i<TourMapExample.stops().size();i++)addChoice(filters,TourMapExample.stops().get(i).name(),i);

  mapFrame=new FrameLayout(a);a.put(a.body,mapFrame,targetHeight(step));
  map=new BasicRouteMapView(a,this::selectSampleStop);
  mapFrame.addView(map,new FrameLayout.LayoutParams(-1,-1));
  var controls=a.stack();controls.setBackground(a.shape(WHITE,LINE,11));controls.setElevation(a.dp(3));
  var plus=a.compactBtn("+","Zoom in on sample map",()->map.magnify(1.5));
  var minus=a.compactBtn("−","Zoom out on sample map",()->map.magnify(1.0/1.5));
  asButton(plus,"Zoom in on sample map");asButton(minus,"Zoom out on sample map");
  a.small(controls,plus,48,48);a.small(controls,minus,48,48);
  var controlPos=new FrameLayout.LayoutParams(-2,-2,Gravity.TOP|Gravity.END);
  controlPos.setMargins(a.dp(12),a.dp(13),a.dp(16),0);mapFrame.addView(controls,controlPos);
  map.onViewportChanged(camera->{
   if(closed)return;
   plus.setEnabled(camera.canZoomIn());plus.setAlpha(camera.canZoomIn()?1f:.5f);
   minus.setEnabled(camera.canZoomOut());minus.setAlpha(camera.canZoomOut()?1f:.5f);
   String zoom="Zoom "+Math.round(camera.zoom()*100)+" percent";
   plus.setStateDescription(zoom);minus.setStateDescription(zoom);
  });
  var credit=a.text("Sample route · Natural Earth",10,INK_SOFT,true);a.padding(credit,8,4,4);
  credit.setBackground(a.shape(WHITE,0,9));var creditPos=new FrameLayout.LayoutParams(-2,-2,Gravity.END|Gravity.BOTTOM);
  creditPos.setMargins(a.dp(12),0,a.dp(16),a.dp(8));mapFrame.addView(credit,creditPos);
  map.onBasemapReady(ready->{if(!ready&&!closed)credit.setText("Sample route · Map background unavailable");});

  var chosen=a.stack();
  chosen.setBackground(a.shape(WHITE,LINE,12));a.padding(chosen,12,10,10);
  chosen.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
  sampleName=a.text("",15,NAVY,true);a.put(chosen,sampleName,-2);a.gap(chosen,5);
  sampleNights=a.text("",13,INK_SOFT,false);a.put(chosen,sampleNights,-2);
  var selectionMargin=new LinearLayout.LayoutParams(-1,-2);
  selectionMargin.setMargins(a.dp(18),a.dp(9),a.dp(18),0);a.body.addView(chosen,selectionMargin);sampleCard=chosen;
  preview=previewBlock();a.put(a.body,preview,-2);
  var bottom=a.stack();a.padding(bottom,20,9,12);
  var action=a.row();a.padding(action,17,14,14);action.setMinimumHeight(a.dp(53));
  action.setBackground(a.shape(SIGNAL,0,14));
  action.setForeground(new RippleDrawable(ColorStateList.valueOf(0x33ffffff),null,a.shape(WHITE,0,14)));
  // Symmetric icon space keeps the label centred while the real Figma chevron remains on the right.
  a.small(action,new View(a),17,17);
  ctaLabel=a.text("",16,WHITE,true);ctaLabel.setGravity(Gravity.CENTER);ctaLabel.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);a.stretch(action,ctaLabel);
  var next=a.asset("intro/continue.png");next.setScaleType(ImageView.ScaleType.FIT_CENTER);a.small(action,next,17,17);a.put(bottom,action,-2);
  a.listen(action,this::advance);asButton(action,"Preview sample route");
  a.pinFooter(bottom);
  show(null,false);
 }
 private void addChoice(LinearLayout bar,String label,int index){
  var choice=a.btn(label,false,()->selectSampleStop(index));asButton(choice,label);
  var p=new LinearLayout.LayoutParams(-2,-2);if(bar.getChildCount()>0)p.setMarginStart(a.dp(8));
  bar.addView(choice,p);choices.add(choice);
 }
 private View previewBlock(){
  var panel=a.stack();panel.setBackground(a.shape(PAPER,LINE,22));a.padding(panel,20,16,12);
  var titleRow=a.row();var label=a.text("Builder preview",20,NAVY,true);label.setAccessibilityHeading(true);a.stretch(titleRow,label);
  var duration=a.text("8 nights",13,INK_SOFT,true);titleRow.addView(duration,new LinearLayout.LayoutParams(-2,-2));a.put(panel,titleRow,-2);a.gap(panel,12);
  for(int i=0;i<TourMapExample.stops().size();i++){
   var line=new View(a);line.setBackgroundColor(LINE);a.put(panel,line,1);
   var row=a.row();a.padding(row,0,10,10);row.setMinimumHeight(a.dp(46));
   a.stretch(row,a.text(TourMapExample.stops().get(i).name(),15,NAVY,true));
   row.addView(a.text(EXAMPLE_NIGHTS[i]+" nights",14,INK_SOFT,true),new LinearLayout.LayoutParams(-2,-2));a.put(panel,row,-2);
  }
  return panel;
 }
 private boolean alive(){return !closed&&!a.isDestroyed()&&a.isTourSurface(this);}
 private void selectSampleStop(int index){
  if(!alive())return;
  if(index< -1||index>=TourMapExample.stops().size())return;
  selected=index;
  if(index==-1)map.resetViewport();
  styleChoices();
  showSampleCard();
  // A quick stop choice must not rewind the already revealed path.
  map.showExample(selected,step.showRoute(),ValueAnimator.areAnimatorsEnabled());
 }
 private void styleChoices(){
  for(int i=0;i<choices.size();i++){
   var choice=choices.get(i);boolean isSelected=i==selected+1;
   choice.setSelected(isSelected);choice.setTextColor(isSelected?WHITE:NAVY);
   choice.setBackground(a.shape(isSelected?NAVY:WHITE,isSelected?0:LINE,11));
  }
 }
 private void showSampleCard(){
  boolean hasSelection=step==FirstRunFlow.Step.PICK&&selected>=0;
  sampleCard.setVisibility(hasSelection?View.VISIBLE:View.GONE);
  if(hasSelection){
   sampleName.setText(TourMapExample.stops().get(selected).name());
   sampleNights.setText("Stop "+(selected+1)+" · "+EXAMPLE_NIGHTS[selected]+" nights");
  }
 }
 private void show(FirstRunFlow.Step prior,boolean animate){
  boolean motion=animate&&ValueAnimator.areAnimatorsEnabled();
  heading.setText(step.title);heading.setContentDescription("Step "+(step.ordinal()+1)+" of 3. "+step.title);
  subtitle.setText(step.description);
  var action=ctaLabel.getParent() instanceof View button?button:null;
  if(action!=null)action.setContentDescription(step.action);
  ctaLabel.setText(step.action);
  for(int i=0;i<progress.size();i++)progress.get(i).setBackground(a.shape(i<=step.ordinal()?SIGNAL:LINE,0,2));
  styleChoices();
  showSampleCard();
  preview.setVisibility(step==FirstRunFlow.Step.BUILDER?View.VISIBLE:View.GONE);
  if(prior==null||prior==FirstRunFlow.Step.BUILDER||step==FirstRunFlow.Step.BUILDER)
   setHeight(targetHeight(step),prior!=null&&motion);
  map.showExample(selected,step.showRoute(),FirstRunFlow.animateReveal(prior,step,motion));
  if(prior!=null)heading.announceForAccessibility("Step "+(step.ordinal()+1)+" of 3. "+step.title);
 }
 private int targetHeight(FirstRunFlow.Step target){
  int h=a.getResources().getConfiguration().screenHeightDp;
  return target==FirstRunFlow.Step.BUILDER?Math.max(155,Math.min(252,(int)(h*.30))):Math.max(195,Math.min(376,(int)(h*.46)));
 }
 private void setHeight(int targetDp,boolean animate){
  if(resize!=null){resize.cancel();resize=null;}
  int height=a.dp(targetDp),start=mapFrame.getLayoutParams().height;
  if(!animate||start<=0||start==height){mapFrame.getLayoutParams().height=height;mapFrame.requestLayout();return;}
  var motion=ValueAnimator.ofInt(start,height);resize=motion;motion.setDuration(PREVIEW_RESIZE_MS);
  motion.setInterpolator(new PathInterpolator(.2f,0f,0f,1f));
  motion.addUpdateListener(frame->{if(resize!=frame||closed)return;mapFrame.getLayoutParams().height=(int)frame.getAnimatedValue();mapFrame.requestLayout();});
  motion.addListener(new AnimatorListenerAdapter(){
   @Override public void onAnimationEnd(Animator animator){if(resize==animator)resize=null;}
  });
  motion.start();
 }
 void advance(){
  if(!alive())return;
  var next=step.next();if(next==null){close(true);return;}
  var prior=step;step=next;show(prior,true);
 }
 void back(){
  if(!alive())return;
  if(step==FirstRunFlow.Step.PICK){close(false);return;}
  var prior=step;step=FirstRunFlow.Step.values()[step.ordinal()-1];show(prior,true);
 }
 void pause(){
  setHeight(targetHeight(step),false);map.showExample(selected,step.showRoute(),false);
 }
 int savedStep(){return step.ordinal();}
 int savedStop(){return selected;}
 void exit(){
  closed=true;if(resize!=null){resize.cancel();resize=null;}
  map.showExample(selected,step.showRoute(),false);
 }
 private void close(boolean forward){if(alive())leave.accept(forward);}
 private void asButton(View view,String label){
  view.setContentDescription(label);view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
  view.setAccessibilityDelegate(new View.AccessibilityDelegate(){
   @Override public void onInitializeAccessibilityNodeInfo(View host,AccessibilityNodeInfo info){
    super.onInitializeAccessibilityNodeInfo(host,info);info.setClassName(Button.class.getName());
   }
  });
 }
}
