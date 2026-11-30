package com.morrovia.android;

import android.content.res.ColorStateList;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.view.View;
import android.widget.ImageButton;
import android.widget.ImageView;
import java.util.HashMap;
import java.util.function.IntConsumer;
import android.widget.LinearLayout;
import android.widget.TextView;
import java.util.List;
import java.util.function.BiConsumer;
import java.util.function.Consumer;

final class ItineraryPanel {
 private static final List<String> PARTS=List.of("morning","afternoon","evening");
 private final PlannerActivity a;
 private final OverviewPanel chrome;
 private final TripCalendarPanel calendarPanel;
 private IntConsumer calendarReturn;
 private int previousDay;
 ItineraryPanel(PlannerActivity a,OverviewPanel chrome){this.a=a;this.chrome=chrome;calendarPanel=new TripCalendarPanel(a,chrome);}
 void clear(){calendarReturn=null;previousDay=0;}
 boolean closeCalendar(){if(calendarReturn==null)return false;openDayFromCalendar(previousDay);return true;}
 private void openDayFromCalendar(int day){
  var handler=calendarReturn;
  if(handler==null)return;
  clear();handler.accept(day);
 }

 void show(String tripTitle,ItineraryReadModel data,Runnable back,String backLabel,int selectedDay,
           BiConsumer<ItineraryReadModel.Day,ItineraryReadModel.PlaceDay> add,Consumer<PersonalPlan.Saved> edit,
           BiConsumer<ItineraryReadModel.Day,ItineraryReadModel.PlaceDay> browse,Consumer<Integer> select,String status,
           String pendingLabel,Runnable review,Runnable retry,Runnable discard,Runnable retryActivity,Runnable discardActivity,Runnable attachDock){
  clear();
  a.initialise("owner-itinerary",chrome.header("Itinerary",tripTitle,back,backLabel));
  attachDock.run();
  var parent=a.body;
  if(status!=null&&!status.isBlank()){var message=a.text(status,14,PlannerActivity.NAVY,true);message.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);a.put(parent,message,-2);a.gap(parent,10);}
  if(review!=null){a.put(parent,a.btn(pendingLabel,false,review),-2);a.gap(parent,8);}
  if(retry!=null){a.put(parent,a.btn("Retry pending save",false,retry),-2);a.gap(parent,8);}
  if(discard!=null){a.put(parent,a.btn("Remove local draft",false,discard),-2);a.gap(parent,12);}
  if(retryActivity!=null){a.put(parent,a.btn("Retry activity save",false,retryActivity),-2);a.gap(parent,8);}
  if(discardActivity!=null){a.put(parent,a.btn("Remove local activity draft",false,discardActivity),-2);a.gap(parent,12);}
  if(data==null){a.put(parent,a.text("The saved itinerary couldn’t be opened.",14,PlannerActivity.INK_SOFT,false),-2);return;}
  if(data.datesNeedReview()){
   a.put(parent,a.text("Some itinerary dates need checking.",14,PlannerActivity.INK_SOFT,true),-2);a.gap(parent,12);
  }
  if(data.days().isEmpty()){a.put(parent,a.text("No saved calendar days to show.",14,PlannerActivity.INK_SOFT,false),-2);showUnplaced(parent,data.unplaced());return;}
  var days=new HashMap<Integer,ItineraryReadModel.Day>();
  var source=new java.util.ArrayList<TripCalendar.Day>();
  for(var day:data.days()){source.add(new TripCalendar.Day(day.number(),day.date()));days.put(day.number(),day);}
  var calendar=TripCalendar.from(source);
  boolean canOpenCalendar=calendar.pageCount()>0;
  var rail=a.row();rail.setGravity(Gravity.CENTER_VERTICAL);rail.setBackground(a.shape(PlannerActivity.WHITE,PlannerActivity.LINE,12));
  var previous=arrow("previous","Previous saved day");var next=arrow("next","Next saved day");
  var date=a.text("",14,PlannerActivity.NAVY,true);date.setGravity(Gravity.CENTER);date.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
  var dateAction=a.row();dateAction.setMinimumHeight(a.dp(44));
  var icon=new ImageView(a);calendarPanel.icon(icon,"trip_calendar_open");icon.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
  if(canOpenCalendar){a.small(dateAction,icon,17,17);date.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);}
  a.stretch(dateAction,date);
  a.small(rail,previous,44,44);a.stretch(rail,dateAction);a.small(rail,next,44,44);a.put(parent,rail,-2);a.gap(parent,22);
  var content=a.stack();a.put(parent,content,-2);
  int current=0;
  for(int i=0;i<data.days().size();i++)if(data.days().get(i).number()==selectedDay){current=i;break;}
  final int[] at={current};
  Runnable update=()->{
   var day=data.days().get(at[0]);
   date.setText(day.dateLabel());if(canOpenCalendar)dateAction.setContentDescription("Trip calendar, "+day.dateLabel());select.accept(day.number());
   previous.setEnabled(at[0]>0);previous.setAlpha(previous.isEnabled()?1f:0.35f);
   next.setEnabled(at[0]<data.days().size()-1);next.setAlpha(next.isEnabled()?1f:0.35f);
   content.removeAllViews();showDay(content,day,add,edit,browse);showUnplaced(content,data.unplaced());
  };
  a.listen(previous,()->{if(at[0]>0){at[0]--;update.run();}});
  a.listen(next,()->{if(at[0]<data.days().size()-1){at[0]++;update.run();}});
  var session=a.activeSession();
  if(canOpenCalendar)calendarPanel.asButton(dateAction,"Trip calendar",()->{
   if(a.body!=parent||session==null||a.activeSession()!=session)return;
   var active=data.days().get(at[0]);previousDay=active.number();
   calendarReturn=number->{
    if(a.activeSession()!=session||!days.containsKey(number))return;
    // Re-enter through the existing update/index callback. The calendar never mutates a day or draft.
    show(tripTitle,data,back,backLabel,number,add,edit,browse,select,status,pendingLabel,review,retry,discard,retryActivity,discardActivity,attachDock);
   };
   var callback=calendarReturn;
   calendarPanel.show(tripTitle,calendar,days,active,()->{if(calendarReturn==callback)closeCalendar();},
     number->{if(calendarReturn==callback)openDayFromCalendar(number);});
  });
  update.run();
 }
 private ImageButton arrow(String asset,String label){
  var v=new ImageButton(a);v.setImageDrawable(a.asset("itinerary/"+asset+".png").getDrawable());v.setScaleType(android.widget.ImageView.ScaleType.FIT_CENTER);
  a.padding(v,14,14,14);v.setContentDescription(label);
  v.setBackground(new RippleDrawable(ColorStateList.valueOf(0x2b3025ce),null,a.shape(PlannerActivity.WHITE,0,10)));
  return v;
 }
 private void showDay(LinearLayout target,ItineraryReadModel.Day day,BiConsumer<ItineraryReadModel.Day,ItineraryReadModel.PlaceDay> add,Consumer<PersonalPlan.Saved> edit,
                      BiConsumer<ItineraryReadModel.Day,ItineraryReadModel.PlaceDay> browse){
  heading(target,day.destinations().isEmpty()?"Destination to confirm":String.join(" → ",day.destinations()),26);
  if(!day.outline().isEmpty()){
   a.gap(target,15);heading(target,"Day outline",15);a.gap(target,8);
   for(String title:day.outline()){card(target,title,"");a.gap(target,6);}
  }
  for(String part:PARTS){
   var plans=day.plans().stream().filter(p->part.equals(p.part())).collect(java.util.stream.Collectors.toList());
   if(!plans.isEmpty())plans(target,part.substring(0,1).toUpperCase(java.util.Locale.UK)+part.substring(1),plans);
  }
  var untimed=day.plans().stream().filter(p->p.part()==null).collect(java.util.stream.Collectors.toList());
  if(!untimed.isEmpty())plans(target,"Other plans",untimed);
  if(day.plans().isEmpty()&&day.personal().isEmpty()){
   a.gap(target,16);a.put(target,a.text("No plans saved for this day.",13,PlannerActivity.INK_SOFT,false),-2);
  }
  if(!day.personal().isEmpty()){
   a.gap(target,18);
   for(var plan:day.personal()){personal(target,plan,false,edit);a.gap(target,6);}
  }
  if(add!=null&&!day.targets().isEmpty()){
   a.gap(target,14);
   int occurrence=0;
   for(var place:day.targets()){
    occurrence++;String choice=day.targets().size()==1?"Add a plan":"Add a plan · "+place.name()+" (stop "+occurrence+")";
    a.put(target,a.btn(choice,false,()->add.accept(day,place)),-2);a.gap(target,6);
   }
  }
  if(browse!=null&&!day.targets().isEmpty()){
   a.gap(target,8);
   int occurrence=0;
   for(var place:day.targets()){
    occurrence++;
    String label=day.targets().size()==1?"Browse activities":"Browse activities · "+place.name()+" (stop "+occurrence+")";
    a.put(target,a.btn(label,false,()->browse.accept(day,place)),-2);a.gap(target,6);
   }
  }
  if(!day.notes().isEmpty()){
   a.gap(target,20);heading(target,"Notes",15);a.gap(target,8);
   for(String note:day.notes()){card(target,note,"");a.gap(target,6);}
  }
 }
 private void showUnplaced(LinearLayout parent,List<PersonalPlan.Saved> entries){
  if(entries.isEmpty())return;
  a.gap(parent,20);heading(parent,"Saved plans without a current day",15);a.gap(parent,8);
  for(var plan:entries){personal(parent,plan,true,null);a.gap(parent,6);}
 }
 private void personal(LinearLayout target,PersonalPlan.Saved plan,boolean unplaced,Consumer<PersonalPlan.Saved> edit){
  var fields=plan.fields();var card=a.row();a.padding(card,12,10,10);card.setMinimumHeight(a.dp(56));
  card.setBackground(a.shape(PlannerActivity.WHITE,PlannerActivity.LINE,12));
  var time=a.text(fields.startsAt(),14,PlannerActivity.NAVY,true);card.addView(time,new LinearLayout.LayoutParams(a.dp(59),-2));
  var details=a.stack();a.put(details,a.text(fields.title(),14,PlannerActivity.NAVY,true),-2);
  a.gap(details,4);a.put(details,a.text(unplaced?"Originally "+plan.target().date():"Your own plan",12,PlannerActivity.INK_SOFT,false),-2);
  if(!fields.location().isEmpty()){a.gap(details,4);a.put(details,a.text(fields.location(),12,PlannerActivity.INK_SOFT,false),-2);}
  if(!fields.notes().isEmpty()){a.gap(details,4);a.put(details,a.text(fields.notes(),12,PlannerActivity.INK_SOFT,false),-2);}
  a.stretch(card,details);
  if(edit!=null){
   var arrow=new ImageView(a);calendarPanel.icon(arrow,"trip_calendar_select");arrow.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
   a.small(card,arrow,20,20);
   card.setBackground(new RippleDrawable(ColorStateList.valueOf(0x2b3025ce),a.shape(PlannerActivity.WHITE,PlannerActivity.LINE,12),null));
   String description="Edit "+fields.title()+" at "+fields.startsAt()+
    (fields.location().isEmpty()?"":", "+fields.location())+(fields.notes().isEmpty()?"":", notes: "+fields.notes());
   time.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
   details.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
   calendarPanel.asButton(card,description,()->edit.accept(plan));
  }
  a.put(target,card,-2);
 }
 private void plans(LinearLayout target,String group,List<ItineraryReadModel.Plan> entries){
  a.gap(target,20);heading(target,group,15);a.gap(target,8);
  for(var item:entries){
   String detail=item.reference()?"Place details unavailable":item.time()!=null?item.time():item.part()==null?"Time not set":"";
   card(target,item.title(),detail);a.gap(target,6);
  }
 }
 private void heading(LinearLayout target,String label,int size){
  TextView title=a.text(label,size,PlannerActivity.NAVY,true);title.setAccessibilityHeading(true);a.put(target,title,-2);
 }
 private void card(LinearLayout target,String title,String detail){
  var card=a.stack();a.padding(card,12,12,12);card.setBackground(a.shape(PlannerActivity.WHITE,PlannerActivity.LINE,12));
  a.put(card,a.text(title,14,PlannerActivity.NAVY,true),-2);
  if(!detail.isEmpty()){a.gap(card,4);a.put(card,a.text(detail,12,PlannerActivity.INK_SOFT,false),-2);}
  a.put(target,card,-2);
 }
}
