package com.morrovia.android;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.res.ColorStateList;
import android.graphics.Rect;
import android.graphics.drawable.RippleDrawable;
import android.net.Uri;
import android.text.SpannableString;
import android.text.style.UnderlineSpan;
import android.view.Gravity;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.Toast;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.LinkedHashMap;
import java.util.Locale;
import java.util.function.Consumer;

/** Browse image-free mapped properties for exactly one saved overnight stop. Selecting never places a booking. */
final class StayChoicesPanel {
 private static final int NAVY=PlannerActivity.NAVY, INK=PlannerActivity.INK_SOFT, LINE=PlannerActivity.LINE,
  WHITE=PlannerActivity.WHITE, LILAC=0xfff2f0ff;
 private static final Uri OSM_CREDIT=Uri.parse("https://www.openstreetmap.org/copyright");
 private static final DateTimeFormatter DATE=DateTimeFormatter.ofPattern("d MMM uuuu",Locale.UK);
 private final PlannerActivity a;
 private final OverviewPanel chrome;
 private StayChoicesReadModel current;
 private MorroviaApi.Session session;
 private String selectedId;
 private boolean mapMode,submitting;
 private long screen;

 StayChoicesPanel(PlannerActivity a,OverviewPanel chrome){this.a=a;this.chrome=chrome;}
 void clear(){++screen;session=null;current=null;selectedId=null;mapMode=false;submitting=false;}

 void show(String title,StayChoicesReadModel model,String status,Runnable retry,Runnable close,
           Consumer<StayChoicesReadModel.Candidate> select){
  var verified=a.activeSession();
  if(verified==null||a.isDestroyed()){clear();a.initialise("owner-private");return;}
  // A new search response can contain different places and opaque capabilities, even for the same date.
  if(session!=verified||current!=model)clear();
  current=model;session=verified;submitting=false;long epoch=++screen;
  Runnable back=close==null?null:()->{if(inView(epoch,verified))close.run();};
  a.initialise("owner-stay-choices",chrome.header("Stay options",title,back,"Back to saved stays"));
  var root=a.body;
  if(model!=null&&model.checkIn()!=null&&model.checkOut()!=null){
   var dates=a.text(date(model.checkIn())+" – "+date(model.checkOut()),14,NAVY,true);
   a.put(root,dates,-2);
   long nights=java.time.temporal.ChronoUnit.DAYS.between(LocalDate.parse(model.checkIn()),LocalDate.parse(model.checkOut()));
   if(nights>0&&model.travellers()>0){
    String facts=nights+(nights==1?" night":" nights")+" · "+model.travellers()+(model.travellers()==1?" traveller":" travellers");
    a.gap(root,5);a.put(root,a.text(facts,12,INK,false),-2);
   }
   a.gap(root,14);
  }
  if(model==null||!"ready".equals(model.state())||model.candidates().isEmpty()){
   String message=status==null||status.isBlank()?stateLabel(model):status;
   var info=a.text(message,14,INK,false);info.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);a.put(root,info,-2);
   if(retry!=null&&(model==null||"unavailable".equals(model.state()))){
    a.gap(root,12);a.put(root,a.btn("Try again",false,()->{if(inView(epoch,verified)&&a.body==root)retry.run();}),-2);
   }
   return;
  }
  var candidates=new LinkedHashMap<String,StayChoicesReadModel.Candidate>();
  var number=new LinkedHashMap<String,Integer>();
  for(var candidate:model.candidates()){
   candidates.put(candidate.id(),candidate);number.put(candidate.id(),number.size()+1);
  }
  if(!candidates.containsKey(selectedId))selectedId=null;
  if(model.center()==null)mapMode=false;
  if(status!=null&&!status.isBlank()){
   var info=a.text(status,13,INK,true);info.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
   a.put(root,info,-2);a.gap(root,13);
  }
  var note=a.text("Mapped properties only. Prices and availability aren’t checked.",12,INK,false);a.put(root,note,-2);a.gap(root,12);
  var interactive=a.stack();a.put(root,interactive,-2);
  long[] paint={0};
  Runnable[] render={null};
  render[0]=()->{
   if(!inView(epoch,verified)||a.body!=root)return;
   long drawing=++paint[0];
   var selected=candidates.get(selectedId);
   interactive.removeAllViews();
   java.util.function.BooleanSupplier active=()->inView(epoch,verified)&&a.body==root&&paint[0]==drawing;
   Consumer<String> choose=id->{
    if(!active.getAsBoolean()||submitting||!candidates.containsKey(id))return;
    selectedId=id;render[0].run();
   };
   if(model.center()!=null){
    var toggle=a.row();toggle.setBackground(a.shape(LILAC,LINE,12));a.padding(toggle,3,3,3);
    a.stretch(toggle,toggle("List",!mapMode,()->{
     if(!active.getAsBoolean()||submitting||!mapMode)return;
     mapMode=false;render[0].run();
    }));
    a.stretch(toggle,toggle("Map",mapMode,()->{
     if(!active.getAsBoolean()||submitting||mapMode)return;
     mapMode=true;render[0].run();
    }));
    a.put(interactive,toggle,-2);a.gap(interactive,12);
   }
   if(mapMode){
    var frame=new FrameLayout(a);frame.setBackground(a.shape(WHITE,LINE,14));frame.setClipToOutline(true);
    var map=new StayCandidateMap(a,model,selectedId,choose);
    frame.addView(map,new FrameLayout.LayoutParams(-1,-1));
    int available=a.getResources().getConfiguration().screenHeightDp;
    int height=Math.max(200,Math.min(460,(int)(available*(selected==null?.49f:.39f))));
    a.put(interactive,frame,height);
    var credit=a.text("",10,INK,true);credit.setVisibility(View.GONE);a.padding(credit,7,4,4);
    credit.setBackground(a.shape(0xfaffffff,LINE,7));
    var corner=new FrameLayout.LayoutParams(-2,-2,Gravity.END|Gravity.BOTTOM);
    corner.setMargins(a.dp(8),a.dp(8),a.dp(8),a.dp(8));frame.addView(credit,corner);
    map.onBasemapReady(ready->{
     if(!active.getAsBoolean()||map.getParent()!=frame)return;
     credit.setText(Boolean.TRUE.equals(ready)?"Basic map · Natural Earth":"Map background unavailable");
     credit.setVisibility(View.VISIBLE);
    });
    a.gap(interactive,9);
    if(selected==null)a.put(interactive,a.text("Select a numbered pin or use List.",12,INK,false),-2);
    else{
     var card=a.stack();card.setBackground(a.shape(WHITE,LINE,12));
     a.put(card,row(selected,number.get(selected.id()),true,()->{
      if(!active.getAsBoolean()||submitting)return;selectedId=null;render[0].run();
     }),-2);
     selectionControls(card,selected,select,active);
     a.put(interactive,card,-2);
    }
   }else{
    LinearLayout selectedCard=null;
    for(var candidate:candidates.values()){
     boolean chosen=selected==candidate;
     var card=a.stack();card.setBackground(a.shape(WHITE,chosen?NAVY:LINE,12));
     var trigger=row(candidate,number.get(candidate.id()),chosen,()->{
      if(!active.getAsBoolean()||submitting)return;
      if(chosen){selectedId=null;render[0].run();}
      else choose.accept(candidate.id());
     });a.put(card,trigger,-2);
     if(chosen){selectionControls(card,candidate,select,active);selectedCard=card;}
     a.put(interactive,card,-2);a.gap(interactive,8);
    }
    if(selectedCard!=null){
     var expanded=selectedCard;
     expanded.post(()->{
      if(active.getAsBoolean()&&expanded.getParent()==interactive){
       // Reveal the selected row after switching from the map or picking a row further down the list.
       var visible=new Rect(0,0,expanded.getWidth(),expanded.getHeight());
       expanded.requestRectangleOnScreen(visible,false);
      }
     });
    }
   }
   a.gap(interactive,9);
   var link=a.text("",12,INK,true);var phrase=new SpannableString("© OpenStreetMap contributors");
   phrase.setSpan(new UnderlineSpan(),0,phrase.length(),0);link.setText(phrase);
   link.setGravity(Gravity.CENTER_VERTICAL);link.setMinHeight(a.dp(44));
   link.setContentDescription("OpenStreetMap contributors, open copyright information");
   a.listen(link,()->{if(active.getAsBoolean())showCopyright();});
   a.put(interactive,link,-2);
  };
  render[0].run();
 }

 private boolean inView(long epoch,MorroviaApi.Session active){return epoch==screen&&a.activeSession()==active&&!a.isDestroyed()&&!a.isFinishing();}
 private String stateLabel(StayChoicesReadModel model){
  if(model==null)return "Finding mapped stays…";
  return switch(model.state()){
   case "empty"->"No mapped stay options found for this stop.";
   case "identity-required"->"Confirm this stop’s location before looking for stays.";
   case "disabled"->"Stay search isn’t available here.";
   default->"Stay options couldn’t be loaded.";
  };
 }
 private View toggle(String label,boolean selected,Runnable action){
  var button=a.btn(label,selected,action);button.setMinHeight(a.dp(44));
  button.setSelected(selected);button.setStateDescription(selected?"Selected":"Not selected");
  if(selected)button.setBackground(a.shape(NAVY,0,9));
  return button;
 }
 private LinearLayout row(StayChoicesReadModel.Candidate candidate,int index,boolean selected,Runnable click){
  var summary=a.row();a.padding(summary,12,11,11);summary.setMinimumHeight(a.dp(65));
  var badge=a.text(Integer.toString(index),13,selected?WHITE:NAVY,true);badge.setGravity(Gravity.CENTER);
  badge.setBackground(a.shape(selected?NAVY:LILAC,selected?0:LINE,15));
  a.small(summary,badge,30,30);var details=a.stack();
  var params=new LinearLayout.LayoutParams(0,-2,1);params.setMarginStart(a.dp(10));params.setMarginEnd(a.dp(8));summary.addView(details,params);
  a.put(details,a.text(candidate.name(),15,NAVY,true),-2);
  if(candidate.address()!=null){a.gap(details,4);a.put(details,a.text(candidate.address(),12,INK,false),-2);}
  var chevron=a.asset(selected?"transport/chevron-up.png":"transport/chevron-down.png");
  a.small(summary,chevron,16,16);
  badge.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
  details.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
  button(summary,(selected?"Close details for ":"Open details for ")+
    "option "+index+", "+candidate.name()+(candidate.address()==null?"":", "+candidate.address()),click);
  summary.setSelected(selected);summary.setStateDescription(selected?"Expanded":"Collapsed");
  return summary;
 }
 private void selectionControls(LinearLayout target,StayChoicesReadModel.Candidate choice,
                                Consumer<StayChoicesReadModel.Candidate> select,java.util.function.BooleanSupplier active){
  var body=a.stack();a.padding(body,12,0,13);
  if(select!=null&&choice.selectionToken()!=null&&!choice.selectionToken().isBlank()){
   var save=a.btn("Save planned stay",true,submitting?null:()->{
    if(submitting||!active.getAsBoolean()||!choice.id().equals(selectedId))return;
    submitting=true;select.accept(choice);
   });
   a.put(body,save,-2);a.gap(body,7);a.put(body,a.text("This won’t book the property.",12,INK,false),-2);
  }else if(choice.selectionToken()==null||choice.selectionToken().isBlank()){
   a.put(body,a.text("This property can be viewed but not saved here.",12,INK,false),-2);
  }
  if(body.getChildCount()>0)a.put(target,body,-2);
 }
 private void showCopyright(){
  // Only a direct tap opens this fixed public copyright page; no trip or property context is included.
  try{a.startActivity(new Intent(Intent.ACTION_VIEW,OSM_CREDIT).addCategory(Intent.CATEGORY_BROWSABLE));}
  catch(ActivityNotFoundException|SecurityException e){Toast.makeText(a,"No browser could open the copyright page.",Toast.LENGTH_SHORT).show();}
 }
 private void button(View target,String label,Runnable click){
  target.setContentDescription(label);target.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
  target.setForeground(new RippleDrawable(ColorStateList.valueOf(0x2b3025ce),null,a.shape(WHITE,0,12)));
  target.setAccessibilityDelegate(new View.AccessibilityDelegate(){
   @Override public void onInitializeAccessibilityNodeInfo(View host,AccessibilityNodeInfo info){
    super.onInitializeAccessibilityNodeInfo(host,info);info.setClassName(Button.class.getName());
   }
  });
  a.listen(target,click);
 }
 private static String date(String value){return DATE.format(LocalDate.parse(value));}
}
