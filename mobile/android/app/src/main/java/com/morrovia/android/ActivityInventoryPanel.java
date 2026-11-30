package com.morrovia.android;

import android.app.Dialog;
import android.content.res.ColorStateList;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.drawable.ColorDrawable;
import android.graphics.drawable.RippleDrawable;
import android.text.TextUtils;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;
import java.net.HttpURLConnection;
import java.net.URI;
import java.text.NumberFormat;
import java.util.*;
import java.util.concurrent.*;
import java.util.function.Consumer;

/** Picker and listing details. Inspections are read-only; a deliberate Add can only return a current token. */
final class ActivityInventoryPanel {
 private static final int NAVY=PlannerActivity.NAVY, INK_SOFT=PlannerActivity.INK_SOFT, PAPER=PlannerActivity.PAPER, WHITE=PlannerActivity.WHITE,
   LINE=PlannerActivity.LINE,SIGNAL=0xffd01866,LILAC=0xfff2f0ff;
 private static final ThreadPoolExecutor PHOTO_WORK=new ThreadPoolExecutor(2,2,15,TimeUnit.SECONDS,new ArrayBlockingQueue<>(18),job->{
  var t=new Thread(job,"Morrovia listing photo");t.setDaemon(true);return t;
 });
 static{PHOTO_WORK.allowCoreThreadTimeOut(true);}
 private final PlannerActivity a;
 private Dialog dialog;
 private ActivityInventoryReadModel current;
 private ActivityInventoryReadModel.Activity selected,detail;
 private MorroviaApi.Session session;
 private Runnable retry,back;
 private Consumer<ActivityInventoryReadModel.Activity> add;
 private boolean submitting;
 private long display;
 private String dayLabel,status;
 private final List<Photo> photos=new ArrayList<>();
 ActivityInventoryPanel(PlannerActivity a,OverviewPanel chrome){this.a=a;}

 void show(String title,String dayLabel,ActivityInventoryReadModel model,String status,Runnable retry,Runnable back,
           Consumer<ActivityInventoryReadModel.Activity> add){
  var active=a.activeSession();
  if(active==null||a.isDestroyed()){clear();return;}
  if(active!=session||model!=current){selected=null;detail=null;}
  this.current=model;this.status=status==null?"":status;this.dayLabel=dayLabel==null||dayLabel.isBlank()?"Saved itinerary day":dayLabel;
  this.retry=retry;this.back=back;this.add=add;this.session=active;this.submitting=false;
  redraw();
 }
 void clear(){
  dismiss();
  current=null;selected=null;detail=null;session=null;retry=null;back=null;add=null;submitting=false;dayLabel=null;status=null;
 }
 private void dismiss(){
  ++display;
  for(var request:photos)request.cancel();
  photos.clear();PHOTO_WORK.purge();
  if(dialog!=null){var old=dialog;dialog=null;old.dismiss();}
 }
 private boolean active(long generation){return generation==display&&session!=null&&a.activeSession()==session&&!a.isDestroyed()&&!a.isFinishing();}
 private void redraw(){
  dismiss();long generation=display;
  if(!active(generation))return;
  final var window=new Dialog(a);
  dialog=window;window.requestWindowFeature(Window.FEATURE_NO_TITLE);window.setCanceledOnTouchOutside(false);
  window.setOnCancelListener(ignored->close(generation));
  var root=a.stack();root.setBackground(a.shape(WHITE,0,24));a.padding(root,20,10,18);
  if(detail==null)showPicker(root,generation);else showDetail(root,detail,generation);
  window.setContentView(root);window.show();
  var chrome=window.getWindow();
  if(chrome!=null){
   chrome.setDimAmount(.32f);chrome.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));chrome.setGravity(Gravity.BOTTOM);
   int available=a.getResources().getConfiguration().screenHeightDp;
   int limit=Math.max(180,Math.min(available-12,detail==null?
     Math.max(220,Math.round(available*(current!=null&&"ready".equals(current.state())?.71f:.42f))):Math.max(300,Math.round(available*.9f))));
   chrome.setLayout(WindowManager.LayoutParams.MATCH_PARENT,a.dp(limit));
  }
 }
 private void close(long generation){
  if(!active(generation))return;
  if(detail!=null){detail=null;redraw();return;}
  Runnable go=back;clear();if(go!=null)go.run();
 }
 private void retry(long generation){
  if(!active(generation)||retry==null||submitting)return;
  Runnable refresh=retry;clear();refresh.run();
 }
 private boolean permitted(ActivityInventoryReadModel.Activity item){
  return !submitting&&add!=null&&item!=null&&item.canSelect()&&current!=null&&"ready".equals(current.state())
    &&current.activities().stream().anyMatch(candidate->candidate==item);
 }
 private void confirm(long generation,ActivityInventoryReadModel.Activity item,View button){
  if(!active(generation)||!permitted(item))return;
  // Suppress a second tap even if the caller keeps the sheet visible while writing.
  submitting=true;button.setEnabled(false);
  Consumer<ActivityInventoryReadModel.Activity> callback=add;
  dismiss();callback.accept(item);
 }

 private void showPicker(LinearLayout root,long generation){
  var grip=new View(a);grip.setBackground(a.shape(LINE,0,2));
  var gripParams=new LinearLayout.LayoutParams(a.dp(36),a.dp(4));gripParams.gravity=Gravity.CENTER_HORIZONTAL;root.addView(grip,gripParams);
  var heading=a.row();var name=a.text("Add activity",24,NAVY,true);name.setAccessibilityHeading(true);a.stretch(heading,name);
  a.small(heading,closeButton("personal_plan_close","Close activity picker",()->close(generation),false),44,44);a.put(root,heading,-2);
  a.put(root,a.text(dayLabel,13,INK_SOFT,false),-2);a.gap(root,15);
  var list=scrollBody(root);
  if(current==null||!"ready".equals(current.state())){
   var title=a.text(listStatus(),14,INK_SOFT,false);title.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);a.put(list,title,-2);
   if(retry!=null&&(current==null||current.retryable())){
    a.gap(list,14);a.put(list,a.btn("Try again",false,()->retry(generation)),-2);
   }
   return;
  }
  if(!status.isBlank())a.put(list,a.text(status,13,INK_SOFT,false),-2);
  var footer=a.stack();a.padding(footer,0,12,0);a.put(root,footer,-2);
  var cards=new LinkedHashMap<String,PickerRow>();
  Runnable refresh=()->{
   if(!active(generation))return;
   for(var card:cards.values())card.refresh();
   footer.removeAllViews();
   if(permitted(selected)){
    var choice=selected;a.put(footer,primary("Add to itinerary",generation,choice),-2);
   }
  };
  for(var item:current.activities()){
   if(!cards.isEmpty())a.gap(list,9);
   var card=new PickerRow(item,generation,refresh);cards.put(item.id(),card);a.put(list,card.row,-2);
  }
  a.gap(list,12);a.put(list,a.text("Availability not checked for this date.",12,INK_SOFT,false),-2);refresh.run();
 }
 private String listStatus(){
  if(!status.isBlank())return status;
  if(current==null)return "Loading activities…";
  return switch(current.state()){
   case "empty"->"No Viator activities were returned for this stop.";
   case "incomplete"->"The results didn’t have enough detail to show.";
   case "identity-required"->"Confirm this stop’s location before looking for activities.";
   default->"Activities are unavailable right now.";
  };
 }
 private final class PickerRow {
  final ActivityInventoryReadModel.Activity item;
  final LinearLayout row=a.row();
  final ImageButton choice;
  PickerRow(ActivityInventoryReadModel.Activity item,long generation,Runnable refresh){
   this.item=item;
   a.padding(row,8,7,7);row.setMinimumHeight(a.dp(88));
   var photo=photo(item.image(),false,generation);a.small(row,photo,72,72);
   var column=a.stack();var params=new LinearLayout.LayoutParams(0,-2,1);params.setMarginStart(a.dp(10));row.addView(column,params);
   var title=a.text(item.title(),14,NAVY,true);title.setMaxLines(2);title.setEllipsize(TextUtils.TruncateAt.END);a.put(column,title,-2);
   a.gap(column,4);a.put(column,a.text(item.searchArea()+(item.duration()==null?"":" · "+duration(item.duration())),12,INK_SOFT,false),-2);
   var meta=a.row();var source=a.text(provider(item),11,PlannerActivity.ACTION,true);a.stretch(meta,source);
   var more=a.text("Details",12,PlannerActivity.ACTION,true);a.padding(more,8,6,6);more.setMinHeight(a.dp(48));more.setGravity(Gravity.CENTER);
   pushButton(more,"Details for "+item.title(),()->{
    if(!active(generation))return;
    detail=item;redraw();
   });
   meta.addView(more,new LinearLayout.LayoutParams(-2,-2));a.put(column,meta,-2);
   if(permitted(item)){
    choice=new ImageButton(a);choice.setBackgroundColor(Color.TRANSPARENT);choice.setScaleType(ImageView.ScaleType.FIT_CENTER);
    a.padding(choice,13,13,13);
    pushButton(choice,"Select "+item.title(),()->{
     if(!active(generation)||!permitted(item))return;
     selected=item;refresh.run();
    });
    a.small(row,choice,48,48);
   }else choice=null;
  }
  void refresh(){
   boolean checked=selected==item&&permitted(item);
   row.setBackground(a.shape(WHITE,checked?NAVY:LINE,12));
   if(choice!=null){
    assignIcon(choice,checked?"activity_selected":"activity_unselected");
    choice.setSelected(checked);choice.setStateDescription(checked?"Selected":"Not selected");
   }
  }
 }
 private void showDetail(LinearLayout root,ActivityInventoryReadModel.Activity item,long generation){
  var scroll=scrollBody(root);
  var hero=photo(item.image(),true,generation);
  var cross=closeButton("activity_detail_close","Back to activity picker",()->close(generation),true);
  var corner=new FrameLayout.LayoutParams(a.dp(44),a.dp(44),Gravity.TOP|Gravity.END);
  corner.setMargins(0,a.dp(9),a.dp(9),0);hero.addView(cross,corner);a.put(scroll,hero,150);
  a.gap(scroll,15);a.put(scroll,a.text("VIATOR ACTIVITY",11,PlannerActivity.ACTION,true),-2);a.gap(scroll,6);
  var title=a.text(item.title(),26,NAVY,true);title.setAccessibilityHeading(true);a.put(scroll,title,-2);
  a.gap(scroll,7);a.put(scroll,a.text("Search area · "+item.searchArea(),13,INK_SOFT,false),-2);
  if(item.description()!=null){a.gap(scroll,10);a.put(scroll,a.text(item.description(),14,INK_SOFT,false),-2);}
  if(item.duration()!=null||item.rating()!=null||item.reviewCount()!=null){
   var facts=a.row();a.padding(facts,13,12,12);facts.setBackground(a.shape(WHITE,LINE,12));
   if(item.duration()!=null)fact(facts,"DURATION",duration(item.duration()));
   if(item.rating()!=null||item.reviewCount()!=null)fact(facts,"VIATOR REVIEWS",ratings(item));
   a.gap(scroll,12);a.put(scroll,facts,-2);
  }
  if(item.indicativePrice()!=null){
   a.gap(scroll,12);a.put(scroll,a.text("Indicative price · "+price(item.indicativePrice()),13,INK_SOFT,false),-2);
  }
  a.gap(scroll,14);a.put(scroll,a.text("Availability not checked for this date.",13,INK_SOFT,false),-2);
  a.gap(scroll,14);
  if(permitted(item)){
   var footer=a.stack();a.padding(footer,0,12,0);a.put(root,footer,-2);
   var match=java.util.regex.Pattern.compile("\\bDay [0-9]{1,4}\\b").matcher(dayLabel);
   a.put(footer,primary(match.find()?"Add to "+match.group():"Add to itinerary",generation,item),-2);
  }
 }
 private void fact(LinearLayout row,String label,String value){
  var cell=a.stack();a.padding(cell,3,0,0);a.put(cell,a.text(label,10,INK_SOFT,true),-2);a.gap(cell,5);a.put(cell,a.text(value,14,NAVY,true),-2);
  row.addView(cell,new LinearLayout.LayoutParams(0,-2,1));
 }
 private String ratings(ActivityInventoryReadModel.Activity item){
  var rating=item.rating();var count=item.reviewCount();
  String score=rating==null?"":"★ "+decimal(rating,2);
  String reviews=count==null?"":count+(count==1?" review":" reviews");
  return score.isEmpty()?reviews:reviews.isEmpty()?score:score+" · "+reviews;
 }
 private String provider(ActivityInventoryReadModel.Activity item){var r=ratings(item);return r.isBlank()?"Viator":"Viator · "+r;}
 private String price(ActivityInventoryReadModel.IndicativePrice amount){
  return amount.currency()+" "+decimal(amount.amount(),2);
 }
 private static String decimal(double number,int places){
  var formatter=NumberFormat.getNumberInstance(Locale.UK);formatter.setMaximumFractionDigits(places);return formatter.format(number);
 }
 private String duration(ActivityInventoryReadModel.Duration time){
  if(time.fixedMinutes()!=null)return "About "+minutes(time.fixedMinutes());
  return minutes(time.fromMinutes())+"–"+minutes(time.toMinutes());
 }
 private String minutes(double value){
  long n=Math.round(value);long hours=n/60,m=n%60;
  return hours==0?n+" min":m==0?hours+"h":hours+"h "+m+" min";
 }
 private LinearLayout scrollBody(LinearLayout root){
  var scroll=new ScrollView(a);scroll.setFillViewport(false);
  var content=a.stack();scroll.addView(content,new FrameLayout.LayoutParams(-1,-2));root.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));
  return content;
 }
 private ImageButton closeButton(String icon,String description,Runnable click,boolean circle){
  var button=new ImageButton(a);assignIcon(button,icon);a.padding(button,12,12,12);button.setScaleType(ImageView.ScaleType.FIT_CENTER);
  button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x293025ce),circle?a.shape(WHITE,0,22):null,a.shape(WHITE,0,22)));
  pushButton(button,description,click);return button;
 }
 private View primary(String label,long generation,ActivityInventoryReadModel.Activity choice){
  var button=a.row();button.setBackground(new RippleDrawable(ColorStateList.valueOf(0x44ffffff),a.shape(SIGNAL,0,14),null));
  button.setMinimumHeight(a.dp(53));a.padding(button,14,10,10);
  var spacer=new View(a);a.small(button,spacer,17,17);
  var text=a.text(label,16,WHITE,true);text.setGravity(Gravity.CENTER);text.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);a.stretch(button,text);
  var arrow=new ImageView(a);assignIcon(arrow,"personal_plan_next");arrow.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);a.small(button,arrow,17,17);
  pushButton(button,label,()->confirm(generation,choice,button));return button;
 }
 private void pushButton(View v,String label,Runnable click){
  v.setContentDescription(label);v.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_YES);
  v.setAccessibilityDelegate(new View.AccessibilityDelegate(){
   @Override public void onInitializeAccessibilityNodeInfo(View host,AccessibilityNodeInfo info){
    super.onInitializeAccessibilityNodeInfo(host,info);info.setClassName(Button.class.getName());
   }
  });
  a.listen(v,click);
 }
 private void assignIcon(ImageView image,String name){
  int res=a.getResources().getIdentifier(name,"drawable",a.getPackageName());if(res!=0)image.setImageResource(res);
 }

 private FrameLayout photo(URI uri,boolean large,long generation){
  var frame=new FrameLayout(a);frame.setBackground(a.shape(LILAC,0,large?14:9));frame.setClipToOutline(true);
  var label=a.text(uri==null?"Photo unavailable":"",10,INK_SOFT,false);label.setGravity(Gravity.CENTER);a.padding(label,4,2,2);
  frame.addView(label,new FrameLayout.LayoutParams(-1,-1));
  if(uri==null)return frame;
  var image=new ImageView(a);image.setScaleType(ImageView.ScaleType.CENTER_CROP);
  image.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
  frame.addView(image,new FrameLayout.LayoutParams(-1,-1));
  var request=new Photo(uri,large?960:270,generation,session,image,label);photos.add(request);
  try{request.future=PHOTO_WORK.submit(request);}catch(RejectedExecutionException e){label.setText("Photo unavailable");}
  return frame;
 }
 private final class Photo implements Runnable {
  final URI uri;final int size;final long generation;final MorroviaApi.Session started;
  final ImageView image;final TextView label;
  volatile boolean cancelled;
  volatile HttpURLConnection connection;
  Future<?> future;
  Photo(URI uri,int size,long generation,MorroviaApi.Session started,ImageView image,TextView label){
   this.uri=uri;this.size=size;this.generation=generation;this.started=started;this.image=image;this.label=label;
  }
  boolean live(){return !cancelled&&a.activeSession()==started;}
  void watch(HttpURLConnection current){connection=current;if(cancelled&&current!=null)current.disconnect();}
  void cancel(){
   cancelled=true;if(future!=null)future.cancel(true);
   var conn=connection;if(conn!=null)try{conn.disconnect();}catch(RuntimeException ignored){}
  }
  public void run(){
   Bitmap result=null;
   try{
    byte[] bytes=ActivityPhotoTransport.read(uri,this::live,this::watch);
    if(bytes!=null&&live())result=bitmap(bytes,size);
   }catch(java.io.IOException|RuntimeException ignored){}
   Bitmap candidate=result;
   a.runOnUiThread(()->{
    if(!live()||!active(generation)){if(candidate!=null)candidate.recycle();return;}
    if(candidate==null)label.setText("Photo unavailable");
    else{label.setVisibility(View.GONE);image.setImageBitmap(candidate);}
   });
  }
 }
 private static Bitmap bitmap(byte[] bytes,int size){
  var options=new BitmapFactory.Options();options.inJustDecodeBounds=true;BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
  int w=options.outWidth,h=options.outHeight;
  if(w<=0||h<=0||w>8192||h>8192||(long)w*h>20_000_000||!ActivityPhotoTransport.supportedMime(options.outMimeType))return null;
  options.inSampleSize=1;
  while((Math.max(w,h)+options.inSampleSize-1)/options.inSampleSize>size)options.inSampleSize*=2;
  options.inJustDecodeBounds=false;
  return BitmapFactory.decodeByteArray(bytes,0,bytes.length,options);
 }
}
