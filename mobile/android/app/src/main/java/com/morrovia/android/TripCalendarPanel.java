package com.morrovia.android;

import android.content.res.ColorStateList;
import android.graphics.Color;
import android.graphics.drawable.RippleDrawable;
import android.view.Gravity;
import android.view.View;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageButton;
import android.widget.ImageView;
import android.widget.LinearLayout;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.Locale;
import java.util.Map;
import java.util.function.IntConsumer;

/** Read-only calendar. Unrepresented dates are context, never writable or jump targets. */
final class TripCalendarPanel {
 private static final int NAVY=PlannerActivity.NAVY,INK_SOFT=PlannerActivity.INK_SOFT,WHITE=PlannerActivity.WHITE,LINE=PlannerActivity.LINE;
 private static final DateTimeFormatter FULL=DateTimeFormatter.ofPattern("EEEE, d MMMM uuuu",Locale.UK);
 private static final DateTimeFormatter DAY_MONTH=DateTimeFormatter.ofPattern("d MMM",Locale.UK);
 private static final String[] WEEKDAYS={"M","T","W","T","F","S","S"};
 private final PlannerActivity a;
 private final OverviewPanel chrome;
 TripCalendarPanel(PlannerActivity a,OverviewPanel chrome){this.a=a;this.chrome=chrome;}

 void show(String tripTitle,TripCalendar calendar,Map<Integer,ItineraryReadModel.Day> days,
           ItineraryReadModel.Day active,Runnable close,IntConsumer jump){
  int firstPage=calendar.pageFor(active.number());
  if(firstPage<0)return;
  a.initialise("owner-itinerary-calendar",chrome.header("Itinerary",tripTitle,close,"Back to itinerary day"));
  if(a.body.getParent() instanceof android.widget.ScrollView scroll){scroll.setFillViewport(true);scroll.setBackgroundColor(WHITE);}
  var heading=a.row();var title=a.text("Trip calendar",24,NAVY,true);title.setAccessibilityHeading(true);a.stretch(heading,title);
  var closer=new ImageButton(a);icon(closer,"personal_plan_close");closer.setScaleType(ImageView.ScaleType.FIT_CENTER);
  closer.setBackgroundColor(Color.TRANSPARENT);a.padding(closer,12,12,12);
  closer.setContentDescription("Close trip calendar");a.listen(closer,close);a.small(heading,closer,44,44);a.put(a.body,heading,-2);
  LocalDate first=active.date(),last=first;
  for(var day:days.values()){
   if(day.date().isBefore(first))first=day.date();if(day.date().isAfter(last))last=day.date();
  }
  String range=first.equals(last)?DAY_MONTH.format(first):DAY_MONTH.format(first)+"–"+DAY_MONTH.format(last);
  a.put(a.body,a.text(tripTitle+" · "+range,13,INK_SOFT,false),-2);a.gap(a.body,16);

  var panel=a.stack();panel.setBackground(a.shape(WHITE,LINE,16));a.padding(panel,10,14,18);a.put(a.body,panel,-2);
  var navigation=a.row();
  var month=a.text("",17,NAVY,true);month.setAccessibilityHeading(true);month.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
  month.setPadding(a.dp(4),0,a.dp(4),0);
  var previous=pageArrow("previous","Previous calendar page");var next=pageArrow("next","Next calendar page");
  if(calendar.pageCount()>1)a.small(navigation,previous,44,44);
  a.stretch(navigation,month);
  if(calendar.pageCount()>1)a.small(navigation,next,44,44);
  a.put(panel,navigation,-2);a.gap(panel,12);
  var labels=a.row();
  labels.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
  for(String weekday:WEEKDAYS){
   var shortDay=a.text(weekday,11,INK_SOFT,false);shortDay.setGravity(Gravity.CENTER);
   labels.addView(shortDay,new LinearLayout.LayoutParams(0,a.dp(24),1));
  }
  a.put(panel,labels,-2);
  var grid=a.stack();a.put(panel,grid,-2);
  int[] at={firstPage};
  Runnable draw=()->{
   var page=calendar.page(at[0]);month.setText(page.heading());
   enabled(previous,at[0]>0);enabled(next,at[0]<calendar.pageCount()-1);
   grid.removeAllViews();
   for(var week:page.weeks()){
    var row=a.row();
    for(var cell:week){
     var day=cell.dayNumber()==null?null:days.get(cell.dayNumber());
     if(day!=null&&!cell.date().equals(day.date()))day=null;
     row.addView(cell(cell.date(),day,active.number(),jump),new LinearLayout.LayoutParams(0,a.dp(48),1));
    }
    a.put(grid,row,-2);
   }
  };
  a.listen(previous,()->{if(at[0]>0){--at[0];draw.run();}});
  a.listen(next,()->{if(at[0]+1<calendar.pageCount()){++at[0];draw.run();}});
  draw.run();
  a.gap(panel,20);
  var legend=a.row();legend(legend,"Trip dates",false);legend(legend,"Selected day",true);
  a.put(panel,legend,-2);a.gap(a.body,22);
  boolean actionable=calendar.page(firstPage).weeks().stream().flatMap(java.util.Collection::stream)
      .anyMatch(c->java.util.Objects.equals(c.dayNumber(),active.number())&&c.date().equals(active.date()));
  if(actionable)showActive(active,jump);
 }
 private void showActive(ItineraryReadModel.Day day,IntConsumer jump){
  var row=a.row();a.padding(row,14,12,12);row.setMinimumHeight(a.dp(66));
  row.setBackground(new RippleDrawable(ColorStateList.valueOf(0x2b3025ce),a.shape(WHITE,LINE,12),null));
  var details=a.stack();
  a.put(details,a.text(day.dateLabel(),15,NAVY,true),-2);
  String stops=String.join(" → ",day.destinations());
  if(!stops.isEmpty()){a.gap(details,5);a.put(details,a.text(stops,13,INK_SOFT,false),-2);}
  details.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);a.stretch(row,details);
  var chevron=new ImageView(a);icon(chevron,"trip_calendar_select");chevron.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
  a.small(row,chevron,20,20);
  asButton(row,"Open "+day.dateLabel()+(stops.isEmpty()?"":", "+stops),()->jump.accept(day.number()));
  a.put(a.body,row,-2);
 }
 private FrameLayout cell(LocalDate date,ItineraryReadModel.Day day,int active,IntConsumer jump){
  var cell=new FrameLayout(a);
  boolean selected=day!=null&&day.number()==active;
  var number=a.text(Integer.toString(date.getDayOfMonth()),13,selected?WHITE:INK_SOFT,selected);
  number.setGravity(Gravity.CENTER);
  number.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
  int size=Math.min(36,Math.max(28,(a.getResources().getConfiguration().screenWidthDp-62)/7));
  var params=new FrameLayout.LayoutParams(a.dp(size),a.dp(size),Gravity.CENTER);
  cell.addView(number,params);
  if(day==null){cell.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);return cell;}
  number.setBackground(a.shape(selected?NAVY:WHITE,selected?0:LINE,18));
  cell.setSelected(selected);
  cell.setForeground(new RippleDrawable(ColorStateList.valueOf(0x283025ce),null,a.shape(WHITE,0,10)));
  asButton(cell,FULL.format(date)+", Day "+day.number(),()->jump.accept(day.number()));
  return cell;
 }
 private void legend(LinearLayout row,String text,boolean selected){
  var item=a.row();var dot=new View(a);dot.setBackground(a.shape(selected?NAVY:WHITE,selected?0:LINE,4));
  a.small(item,dot,8,8);
  var label=a.text(text,11,INK_SOFT,false);label.setPadding(a.dp(6),0,a.dp(12),0);
  item.addView(label,new LinearLayout.LayoutParams(-2,-2));
  row.addView(item,new LinearLayout.LayoutParams(-2,-2));
 }
 private ImageButton pageArrow(String asset,String label){
  var v=new ImageButton(a);
  v.setImageDrawable(a.asset("itinerary/"+asset+".png").getDrawable());v.setScaleType(ImageView.ScaleType.FIT_CENTER);
  a.padding(v,14,14,14);v.setContentDescription(label);
  v.setBackground(new RippleDrawable(ColorStateList.valueOf(0x2b3025ce),null,a.shape(WHITE,0,10)));
  return v;
 }
 private static void enabled(View v,boolean enabled){v.setEnabled(enabled);v.setAlpha(enabled?1f:.35f);}
 void icon(ImageView view,String name){
  int res=a.getResources().getIdentifier(name,"drawable",a.getPackageName());
  if(res!=0)view.setImageResource(res);
 }
 void asButton(View view,String label,Runnable action){
  a.listen(view,action);view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);view.setContentDescription(label);
  view.setAccessibilityDelegate(new View.AccessibilityDelegate(){
   @Override public void onInitializeAccessibilityNodeInfo(View host,AccessibilityNodeInfo info){
    super.onInitializeAccessibilityNodeInfo(host,info);info.setClassName(Button.class.getName());
   }
  });
 }
}
