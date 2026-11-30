package com.morrovia.android;

import android.animation.ValueAnimator;
import android.content.Intent;
import android.app.Activity;
import android.app.AlertDialog;
import android.app.DatePickerDialog;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.animation.PathInterpolator;
import android.widget.*;
import org.json.*;
import java.io.*;
import java.net.URI;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.util.concurrent.Executors;
import java.util.concurrent.ExecutorService;

/** Native route planning. The optional example cannot alter the real guest or saved trip. */
public final class PlannerActivity extends Activity {
 static final int NAVY=0xff17106f, INK_SOFT=0xff514b83, ACTION=0xff3025ce, PAPER=0xfffbfaff, LINE=0xffd9d8ee, WHITE=0xffffffff;
 private static final int SPLASH_BLUE=0xff161342;
 private final ExecutorService io=Executors.newFixedThreadPool(2);
 private TripEditor editor=new TripEditor();
 private android.util.AtomicFile draftFile;
 private boolean quarantine=false;
 private long canonicalRevision=-1,storedRevision=-1,storedCanonicalRevision=-1;
 private MorroviaApi stage;
 private LinearLayout root;
 private FrameLayout contentFrame;
 private LinearLayout contentStack,workspaceDock;
 private View workspaceOverlay;
 private OnboardingScreen intro;
 private FrameLayout splashVeil;
 private View launchUnder,exitSlide,exitShield,exitIncoming;
 private int launchStatus,launchNavigation,launchFlags;
 private LinearLayout searchAccount;
 private TextView searchFeedback;
 LinearLayout body;
 private AppAccount account;
 private OwnerTrips owner;
 private boolean details=false,working=false;
 private String screen="search", message="";
 private JSONObject viewTrip;
 private Typeface geist,bold;
 @Override public void onCreate(Bundle b){
  super.onCreate(b);
  try{geist=new Typeface.Builder(getAssets(),"Geist-Variable.ttf").setFontVariationSettings("'wght' 400").build();bold=new Typeface.Builder(getAssets(),"Geist-Variable.ttf").setFontVariationSettings("'wght' 700").build();}catch(RuntimeException e){geist=Typeface.create("sans-serif",0);bold=Typeface.create("sans-serif",1);}
  getWindow().setNavigationBarColor(PAPER);
  getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
  draftFile=new android.util.AtomicFile(new File(getNoBackupFilesDir(),"guest-builder.v1"));
  setRecentsScreenshotEnabled(false);
  if(ConnectedBuild.allowed(getPackageName())){
   stage=new MorroviaApi(URI.create("https://staging.morrovia.com"));
   account=new AppAccount(this,stage);owner=new OwnerTrips(this,stage,io);
  }
  // Android's own starting window is the same blue, without a competing square icon/animation.
  getSplashScreen().setOnExitAnimationListener(view->view.remove());
  Intent launch=getIntent();boolean launcher=launch!=null&&Intent.ACTION_MAIN.equals(launch.getAction());
  if(account!=null)account.intent(launch);
  restoreDraft();
  boolean localContext=storedRevision>=0||quarantine||(account!=null&&account.hasLocalRecord());
  var continued=b==null?null:FirstRunFlow.restoreStep(b.getInt("intro-step",-1),launcher,localContext);
  if(continued!=null){startTour(continued,b.getInt("intro-stop",-1));return;}
  switch(FirstRunFlow.entry(b==null&&launcher,localContext,tourSeen(),ValueAnimator.areAnimatorsEnabled())){
   case DIRECT -> search();
   case TOUR -> startTour();
   case SPLASH_SEARCH -> {search();startSplash();}
   case SPLASH_TOUR -> {startTour();startSplash();}
  }
 }
 private boolean tourSeen(){return getSharedPreferences("native-tour",MODE_PRIVATE).getBoolean("seen-v1",false);}
 boolean isTourSurface(OnboardingScreen view){return intro==view&&screen.equals("intro");}
 private void startTour(){startTour(FirstRunFlow.Step.PICK,-1);}
 private void startTour(FirstRunFlow.Step initial,int stop){
  if(intro!=null)return;
  intro=new OnboardingScreen(this,initial,stop,this::leaveTour);
 }
 @Override protected void onSaveInstanceState(Bundle state){
  super.onSaveInstanceState(state);
  if(intro!=null&&screen.equals("intro")){state.putInt("intro-step",intro.savedStep());state.putInt("intro-stop",intro.savedStop());}
 }
 private void leaveTour(boolean forward){
  if(intro==null||!screen.equals("intro"))return;
  getSharedPreferences("native-tour",MODE_PRIVATE).edit().putBoolean("seen-v1",true).apply();
  finishSplash();var outgoing=root;int width=outgoing.getWidth();
  intro.exit();intro=null;search();
  if(forward&&width>0&&ValueAnimator.areAnimatorsEnabled())pushSearch(outgoing,width);
 }
 private void clearEntryMotion(){
  finishSplash();finishSearchPush();
  if(intro!=null){intro.exit();intro=null;}
 }
 private void startSplash(){
  if(!ValueAnimator.areAnimatorsEnabled()||splashVeil!=null)return;
  var host=(FrameLayout)findViewById(android.R.id.content);
  launchUnder=root;launchStatus=getWindow().getStatusBarColor();launchNavigation=getWindow().getNavigationBarColor();
  launchFlags=getWindow().getDecorView().getSystemUiVisibility();
  getWindow().setStatusBarColor(SPLASH_BLUE);getWindow().setNavigationBarColor(SPLASH_BLUE);getWindow().getDecorView().setSystemUiVisibility(0);
  launchUnder.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
  var veil=new FrameLayout(this);splashVeil=veil;veil.setBackgroundColor(SPLASH_BLUE);veil.setClickable(true);
  veil.setAccessibilityPaneTitle("Morrovia");
  var logo=asset("intro/splash-wordmark.png");logo.setScaleType(ImageView.ScaleType.FIT_CENTER);
  veil.addView(logo,new FrameLayout.LayoutParams(dp(168),dp(34),Gravity.CENTER));
  host.addView(veil,new FrameLayout.LayoutParams(-1,-1));
  veil.postDelayed(()->{
   if(isDestroyed()||splashVeil!=veil)return;
   if(!ValueAnimator.areAnimatorsEnabled()){finishSplash();return;}
   veil.animate().alpha(0f).setDuration(FirstRunFlow.SPLASH_FADE_MS).setInterpolator(new PathInterpolator(.2f,0f,0f,1f))
    .withEndAction(()->{if(splashVeil==veil)finishSplash();}).start();
  },FirstRunFlow.SPLASH_HOLD_MS);
 }
 private void finishSplash(){
  var veil=splashVeil;if(veil==null)return;
  splashVeil=null;veil.animate().cancel();
  if(veil.getParent() instanceof FrameLayout host)host.removeView(veil);
  if(launchUnder!=null)launchUnder.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);launchUnder=null;
  getWindow().setStatusBarColor(launchStatus);getWindow().setNavigationBarColor(launchNavigation);
  getWindow().getDecorView().setSystemUiVisibility(launchFlags);
 }
 private void pushSearch(View outgoing,int width){
  var host=(FrameLayout)findViewById(android.R.id.content);
  if(outgoing.getParent()!=null||root.getParent()!=host)return;
  exitSlide=outgoing;exitIncoming=root;exitShield=new View(this);exitShield.setClickable(true);
  outgoing.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
  exitIncoming.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS);
  exitIncoming.setTranslationX(width);
  host.addView(outgoing,0,new FrameLayout.LayoutParams(-1,-1));host.addView(exitShield,new FrameLayout.LayoutParams(-1,-1));
  var easing=new PathInterpolator(.22f,1f,.36f,1f);
  outgoing.animate().translationX(-width).setDuration(FirstRunFlow.SEARCH_PUSH_MS).setInterpolator(easing).start();
  final View incoming=exitIncoming;
  incoming.animate().translationX(0).setDuration(FirstRunFlow.SEARCH_PUSH_MS).setInterpolator(easing)
   .withEndAction(()->{if(exitIncoming==incoming)finishSearchPush();}).start();
 }
 private void finishSearchPush(){
  var incoming=exitIncoming;if(incoming==null)return;
  exitIncoming=null;incoming.animate().cancel();incoming.setTranslationX(0);
  incoming.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
  if(exitSlide!=null){exitSlide.animate().cancel();if(exitSlide.getParent() instanceof FrameLayout host)host.removeView(exitSlide);}
  if(exitShield!=null&&exitShield.getParent() instanceof FrameLayout host)host.removeView(exitShield);
  exitSlide=null;exitShield=null;
 }
 private boolean matchingGuest(JSONObject value){
  return value!=null&&editor.id().equals(value.optString("id"))&&value.optInt("schemaVersion")==2&&value.has("ownerId")&&value.isNull("ownerId");
 }
 private void restoreDraft(){
  try(var in=draftFile.openRead()){
   byte[] bytes=in.readNBytes(DraftCheckpoint.MAX_BYTES+1);var restored=DraftCheckpoint.read(bytes);
   var candidate=restored.canonical()==null?null:new JSONObject(restored.canonical());editor=restored.editor();
   if(candidate!=null&&!matchingGuest(candidate))throw new IOException("Not this guest trip");
   viewTrip=candidate;storedRevision=editor.revision();canonicalRevision=storedCanonicalRevision=candidate==null?-1:storedRevision;
   message="Draft restored on this device.";
  }catch(FileNotFoundException e){if(draftFile.getBaseFile().exists())preserveUnreadableDraft();}
  catch(IOException|JSONException e){preserveUnreadableDraft();}
 }
 private void preserveUnreadableDraft(){
  quarantine=true;editor=new TripEditor();viewTrip=null;message="The saved draft could not be opened. It has been kept unchanged.";
 }
 private void checkpoint(){
  if(draftFile==null||quarantine||editor.revision()==0||storedRevision==editor.revision()&&storedCanonicalRevision==(canonicalRevision==editor.revision()?canonicalRevision:-1))return;
  FileOutputStream out=null;
  try{
   boolean hasCanonical=canonicalRevision==editor.revision()&&matchingGuest(viewTrip);
   byte[] bytes=DraftCheckpoint.write(editor,hasCanonical?viewTrip.toString():null);
   out=draftFile.startWrite();out.write(bytes);draftFile.finishWrite(out);out=null;
   storedRevision=editor.revision();storedCanonicalRevision=hasCanonical?canonicalRevision:-1;
  }catch(IOException e){
   if(out!=null)draftFile.failWrite(out);message="This device could not keep your latest changes. Your open draft is still here.";updateSearchFeedback();
  }
 }
 @Override protected void onNewIntent(Intent i){
  super.onNewIntent(i);
  if(account==null)return; // The launcher-only offline build does not consume any external intents.
  if(i!=null&&Intent.ACTION_VIEW.equals(i.getAction())&&(intro!=null||splashVeil!=null||exitIncoming!=null)){clearEntryMotion();search();}
  account.intent(i);
 }
 @Override protected void onResume(){super.onResume();if(account!=null)account.resume();}
 @Override protected void onPause(){finishSplash();finishSearchPush();if(intro!=null)intro.pause();if(account!=null)account.pause();checkpoint();super.onPause();}
 MorroviaApi.Session activeSession(){return account==null?null:account.session();}
 void ownerAuthRejected(MorroviaApi.Session s){if(s!=null&&activeSession()==s){account.refresh();owner.back();}}
 void accountLocked(){owner.clearVisible();if(!screen.startsWith("owner-"))refreshGuest();}
 void accountChanged(String trip,long revision){
  if(owner.redraw())return;
  // Resume only the same local itinerary; a handoff is never permission to save, adopt, or replace it.
  if(!trip.isEmpty()&&editor.id().equals(trip)&&editor.revision()==revision&&canonicalRevision==revision&&matchingGuest(viewTrip)){
   clearEntryMotion();itinerary();return;
  }
  if(intro!=null&&account.mode()!=AppAccount.Mode.GUEST&&account.mode()!=AppAccount.Mode.CHECKING){clearEntryMotion();search();return;}
  refreshGuest();
 }
 private void refreshGuest(){
  if(screen.equals("intro"))return;
  if(screen.equals("search")&&searchAccount!=null){updateSearchFeedback();searchAccount.removeAllViews();accountControls(searchAccount,false);return;}
  if(screen.equals("itinerary")&&viewTrip!=null)itinerary();else if(screen.equals("builder"))builder();else search();
 }
 private void accountControls(LinearLayout rows,boolean forDraft){
  gap(rows,16);
  if(account==null){put(rows,text("Offline QA · Search and sign-in unavailable",13,INK_SOFT,false),-2);return;}
  switch(account.mode()){
   case CHECKING->put(rows,text("Checking account…",13,INK_SOFT,false),-2);
   case GUEST->put(rows,btn(forDraft?"Sign in to save":"Sign in",false,()->account.begin(forDraft?editor.id():"",forDraft?editor.revision():-1)),48);
   case BROWSER->put(rows,btn("Cancel sign-in",false,account::cancel),48);
   case RECHECK,REVOKE->put(rows,btn(account.mode()==AppAccount.Mode.REVOKE?"Finish sign-out":"Check sign-in",false,account::refresh),48);
   case UNVERIFIED->{put(rows,btn("Check sign-in",false,account::refresh),48);gap(rows,6);put(rows,btn("Sign out",false,account::signOut),48);}
   case VERIFIED->{
    if(!account.label().isBlank())put(rows,text("Signed in as "+account.label(),13,INK_SOFT,false),-2);
    if(forDraft){gap(rows,6);put(rows,btn("Save to My Trips",true,()->{
     if(canonicalRevision==editor.revision()&&matchingGuest(viewTrip))owner.saveGuest(viewTrip);
    }),48);}
    gap(rows,6);put(rows,btn("My Trips",false,owner::list),48);
    gap(rows,6);put(rows,btn("Sign out",false,account::signOut),48);
   }
  }
  if(!account.note().isBlank()){gap(rows,6);put(rows,text(account.note(),13,INK_SOFT,false),-2);}
 }
 @Override public void onDestroy(){clearEntryMotion();io.shutdownNow();super.onDestroy();}
 int dp(float x){return Math.round(x*getResources().getDisplayMetrics().density);}
 LinearLayout stack(){LinearLayout l=new LinearLayout(this);l.setOrientation(LinearLayout.VERTICAL);return l;}
 LinearLayout row(){LinearLayout l=new LinearLayout(this);l.setGravity(Gravity.CENTER_VERTICAL);return l;}
 void put(LinearLayout p,View v,int height){p.addView(v,new LinearLayout.LayoutParams(-1,height<0?height:dp(height)));}
 void small(LinearLayout p,View v,int w,int h){p.addView(v,new LinearLayout.LayoutParams(dp(w),dp(h)));}
 void stretch(LinearLayout p,View v){p.addView(v,new LinearLayout.LayoutParams(0,-2,1));}
 void gap(LinearLayout p,int h){put(p,new View(this),h);}
 void padding(View v,int h,int top,int bottom){v.setPadding(dp(h),dp(top),dp(h),dp(bottom));}
 GradientDrawable shape(int colour,int stroke,int rad){GradientDrawable d=new GradientDrawable();d.setColor(colour);d.setCornerRadius(dp(rad));if(stroke!=0)d.setStroke(dp(1),stroke);return d;}
 TextView text(String value,int size,int colour,boolean strong){
  TextView t=new TextView(this);t.setText(value);t.setTextSize(size);t.setTextColor(colour);t.setTypeface(strong?bold:geist);t.setIncludeFontPadding(false);return t;
 }
 TextView navigationLabel(String value,int colour,boolean selected){
  var label=text(value,10,colour,selected);label.setGravity(Gravity.CENTER);
  if(!selected)label.setTypeface(Typeface.create(geist,500,false));
  return label;
 }
 void listen(View v,Runnable r){if(r!=null){v.setFocusable(true);v.setOnClickListener(w->r.run());}}
 TextView btn(String s,boolean primary,Runnable r){
  TextView t=text(s,13,primary?WHITE:NAVY,true);t.setGravity(Gravity.CENTER);padding(t,12,8,8);t.setMinHeight(dp(48));
  t.setBackground(shape(r==null?0xffefedf5:primary?ACTION:WHITE,r==null?LINE:primary?0:LINE,11));
  if(r==null){t.setTextColor(INK_SOFT);t.setEnabled(false);}else listen(t,r);return t;
 }
 TextView compactBtn(String s,String label,Runnable r){TextView v=btn(s,false,r);v.setContentDescription(label);padding(v,0,0,0);v.setMinHeight(dp(44));return v;}
 ImageView asset(String filename){ImageView view=new ImageView(this);view.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);try(InputStream s=getAssets().open(filename)){view.setImageBitmap(BitmapFactory.decodeStream(s));}catch(IOException ignored){}return view;}
 void initialise(String name){initialise(name,null);}
 void initialise(String name,View fixedHeader){
  screen=name;searchAccount=null;searchFeedback=null;root=stack(); root.setBackgroundColor(PAPER);setContentView(root);
  contentFrame=new FrameLayout(this);contentStack=stack();workspaceDock=null;workspaceOverlay=null;
  contentFrame.addView(contentStack,new FrameLayout.LayoutParams(-1,-1));
  root.addView(contentFrame,new LinearLayout.LayoutParams(-1,0,1));
  if(name.startsWith("owner-")||"intro".equals(name)){
   getWindow().setStatusBarColor(PAPER);
   getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
  }
  if(fixedHeader!=null)put(contentStack,fixedHeader,-2);
  ScrollView scroll=new ScrollView(this);scroll.setFillViewport(false);
  contentStack.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));body=stack();padding(body,20,14,14);scroll.addView(body);
 }
 void tripDock(WorkspaceNav.Tab selected,java.util.function.Consumer<WorkspaceNav.Tab> navigate,
               Runnable close,Runnable stays,Runnable title,Runnable trips){
  if(workspaceDock!=null)root.removeView(workspaceDock);
  if(workspaceOverlay!=null){contentFrame.removeView(workspaceOverlay);workspaceOverlay=null;}
  boolean more=selected==WorkspaceNav.Tab.MORE;
  contentStack.setImportantForAccessibility(more?View.IMPORTANT_FOR_ACCESSIBILITY_NO_HIDE_DESCENDANTS:View.IMPORTANT_FOR_ACCESSIBILITY_AUTO);
  contentStack.setDescendantFocusability(more?android.view.ViewGroup.FOCUS_BLOCK_DESCENDANTS:android.view.ViewGroup.FOCUS_BEFORE_DESCENDANTS);
  if(more&&contentStack.findFocus()!=null)contentStack.findFocus().clearFocus();
  if(more){
   workspaceOverlay=TripDock.more(this,close,stays,title,trips);
   contentFrame.addView(workspaceOverlay,new FrameLayout.LayoutParams(-1,-1));
  }
  workspaceDock=TripDock.bar(this,selected,navigate);
  put(root,workspaceDock,-2);
 }
 void pinFooter(View footer){put(root,footer,-2);}
 void footer(String name,Runnable call){LinearLayout strip=stack();padding(strip,20,12,14);put(strip,btn(name,true,call),54);put(root,strip,-2);}
 void header(String title,String line,Runnable goBack){LinearLayout top=row();small(top,compactBtn("‹","Back",goBack),44,44);LinearLayout s=stack();put(s,text(title,28,NAVY,true),-2);gap(s,4);put(s,text(line,13,INK_SOFT,false),-2);stretch(top,s);put(body,top,-2);gap(body,20);}
 void search(){
  initialise("search");getWindow().setStatusBarColor(SPLASH_BLUE);
  getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
  padding(body,0,0,0);
  var hero=new FrameLayout(this);hero.setBackgroundColor(SPLASH_BLUE);
  var photo=asset("search-hero.png");photo.setScaleType(ImageView.ScaleType.CENTER_CROP);
  hero.addView(photo,new FrameLayout.LayoutParams(-1,-1));
  // The original Figma overlay uses this exact brand colour and two opacities.
  var shade=new View(this);shade.setBackground(new GradientDrawable(GradientDrawable.Orientation.TOP_BOTTOM,new int[]{0xf0141234,0x40141234}));
  hero.addView(shade,new FrameLayout.LayoutParams(-1,-1));
  var heroCopy=stack();padding(heroCopy,20,16,44);
  var logo=asset("white-brand.png");logo.setScaleType(ImageView.ScaleType.FIT_START);small(heroCopy,logo,119,31);
  gap(heroCopy,26);var headline=text("Multi-stop trips,\nmade simple.",34,WHITE,true);headline.setAccessibilityHeading(true);
  put(heroCopy,headline,-2);hero.addView(heroCopy,new FrameLayout.LayoutParams(-1,-1));
  float fontScale=getResources().getConfiguration().fontScale;
  put(body,hero,(int)Math.min(440,Math.max(269,269+(fontScale-1)*140)));

  // Only real controls appear here: the approved mock's free-text mode and
  // return-to-origin tab are not part of this native planner path.
  var form=stack();form.setBackground(shape(PAPER,0,22));padding(form,14,16,18);
  var lifted=new LinearLayout.LayoutParams(-1,-2);lifted.setMargins(dp(10),-dp(38),dp(10),0);body.addView(form,lifted);
  var planMode=text("Plan with stops",15,NAVY,true);planMode.setAccessibilityHeading(true);put(form,planMode,-2);gap(form,9);
  var underline=new View(this);underline.setBackground(shape(ACTION,0,2));small(form,underline,138,3);gap(form,18);
  var destinations=text("Destinations",13,INK_SOFT,true);destinations.setAccessibilityHeading(true);put(form,destinations,-2);
  for(var stop:editor.stops()){gap(form,8);put(form,btn(stop.place().name()+" · "+stop.place().country(),false,this::builder),-2);}
  gap(form,8);put(form,btn("+  Add destination",false,()->choosePlace(this::search)),-2);
  gap(form,16);put(form,btn(editor.start()==null?"Travel dates · Choose dates":"Travel dates · "+dateSummary(),false,this::dates),-2);
  gap(form,8);var people=row();people.setBackground(shape(WHITE,LINE,11));padding(people,12,5,5);
  var person=text(editor.travellers()+(editor.travellers()==1?" traveller":" travellers"),15,NAVY,true);stretch(people,person);
  small(people,compactBtn("−","Remove traveller",()->{editor.travellers(-1);search();}),48,48);
  small(people,compactBtn("+","Add traveller",()->{editor.travellers(1);search();}),48,48);put(form,people,-2);
  searchFeedback=text("",13,INK_SOFT,false);padding(searchFeedback,0,12,0);
  searchFeedback.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);put(form,searchFeedback,-2);updateSearchFeedback();
  searchAccount=stack();put(form,searchAccount,-2);accountControls(searchAccount,false);
  gap(form,8);put(form,btn("Take the tour",false,this::startTour),-2);
  footer("Plan my trip",stage==null||editor.stops().isEmpty()||editor.start()==null||editor.end()==null?null:this::builder);
 }
 private void updateSearchFeedback(){
  if(searchFeedback!=null){searchFeedback.setText(message);searchFeedback.setVisibility(message.isBlank()?View.GONE:View.VISIBLE);}
 }
 String dateSummary(){if(editor.start()==null||editor.end()==null)return "Choose dates";DateTimeFormatter f=DateTimeFormatter.ofPattern("d MMM");return editor.start().format(f)+"–"+editor.end().format(f);}
 void dates(){
  LocalDate a=editor.start()==null?LocalDate.now().plusDays(1):editor.start();
  new DatePickerDialog(this,(start,y,m,d)->{
   LocalDate b=LocalDate.of(y,m+1,d),e=editor.end()==null||!editor.end().isAfter(b)?b.plusDays(6):editor.end();
   DatePickerDialog picker=new DatePickerDialog(this,(end,ey,em,ed)->{editor.dates(b,LocalDate.of(ey,em+1,ed));if(screen.equals("builder"))builder();else search();},e.getYear(),e.getMonthValue()-1,e.getDayOfMonth());
   picker.getDatePicker().setMinDate(b.plusDays(1).atStartOfDay(java.time.ZoneId.systemDefault()).toInstant().toEpochMilli());picker.setTitle("End date");picker.show();
  },a.getYear(),a.getMonthValue()-1,a.getDayOfMonth()).show();
 }
 void choosePlace(Runnable after){
  LinearLayout wrap=stack();padding(wrap,18,14,8);
  EditText input=new EditText(this);input.setSingleLine(true);input.setTextSize(16);input.setHint("Search for a city");put(wrap,input,51);
  final var api=stage;
  TextView status=text(api==null?"Destination search is disabled in Offline QA.":"Search for a destination to add it.",13,INK_SOFT,false);put(wrap,status,-2);
  ScrollView scroll=new ScrollView(this);LinearLayout results=stack();scroll.addView(results);put(wrap,scroll,265);
  AlertDialog dialog=new AlertDialog.Builder(this).setTitle("Add destination").setView(wrap).setNegativeButton("Cancel",null).setPositiveButton("Search",null).create();
  dialog.setOnShowListener(unused->{
   var searchButton=dialog.getButton(AlertDialog.BUTTON_POSITIVE);
   if(api==null){searchButton.setEnabled(false);return;}
   searchButton.setOnClickListener(v->{
    String query=input.getText().toString().trim();if(query.length()<2){status.setText("Enter at least two characters.");return;}
    dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(false);results.removeAllViews();status.setText("Finding places…");
    io.execute(()->{
     JSONArray candidates=null;
     try{var result=api.searchPlaces(query);if(result.successful())candidates=new JSONObject(result.body()).optJSONArray("candidates");}catch(Exception ignored){}
     final JSONArray found=candidates;
     runOnUiThread(()->{
      if(!dialog.isShowing()||isDestroyed())return;dialog.getButton(AlertDialog.BUTTON_POSITIVE).setEnabled(true);
      if(found==null){status.setText("Search is unavailable. Try again.");return;}
      int shown=0;
      for(int i=0;i<found.length()&&shown<6;i++){JSONObject x=found.optJSONObject(i);if(x==null)continue;
       JSONArray a=x.optJSONArray("coordinates");if(a==null||a.length()!=2)continue;
       String kind=x.optString("routability");if(!kind.isBlank()&&!kind.equals("direct_destination"))continue;
       try{var place=new TripEditor.Place(x.optString("canonicalPlaceId"),x.optString("name"),x.optString("country"),a.optDouble(0),a.optDouble(1));
        String context=place.country()+(x.optString("region").isBlank()?"":" · "+x.optString("region"));
        gap(results,6);put(results,btn(place.name()+"\n"+context,false,()->{editor.add(place);dialog.dismiss();after.run();}),55);shown++;
       }catch(IllegalArgumentException ignored){}
      }
      status.setText(shown==0?"No matching destination found. Try a nearby city.":"Choose the destination you meant.");
     });
    });
   });
  });
  dialog.show();
 }
 void builder(){
  initialise("builder");getWindow().setStatusBarColor(PAPER);
  getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR|View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
  header("Builder",editor.stops().isEmpty()?"New trip":editor.stops().get(0).place().country(),this::search);
  put(body,btn("Trip details  "+(details?"▴":"▾")+"\n"+dateSummary()+" · "+editor.travellers()+" travellers",false,()->{details=!details;builder();}),64);
  if(details){gap(body,8);put(body,btn("Edit travel dates",false,this::dates),45);gap(body,6);put(body,btn("Edit travellers on Search",false,this::search),45);}
  gap(body,22);LinearLayout title=row();stretch(title,text("Stops",28,NAVY,true));putRight(title,text(editor.allocated()+" / "+editor.nights()+" nights",13,INK_SOFT,true));put(body,title,-2);gap(body,10);
  for(int i=0;i<editor.stops().size();i++){
   final int at=i;TripEditor.Stop stop=editor.stops().get(i);
   View line=new View(this);line.setBackgroundColor(LINE);put(body,line,1);
   LinearLayout item=row(), names=stack();padding(names,4,9,9);put(names,text(stop.place().name(),16,NAVY,true),-2);gap(names,4);put(names,text(i==0?"Starts here":stop.place().country(),12,INK_SOFT,false),-2);stretch(item,names);
   small(item,compactBtn("−","Remove one night in "+stop.place().name(),()->{editor.adjust(at,-1);builder();}),44,46);
   TextView value=text(Integer.toString(stop.nights()),16,NAVY,true);value.setGravity(Gravity.CENTER);small(item,value,31,46);
   small(item,compactBtn("+","Add one night in "+stop.place().name(),()->{editor.adjust(at,1);builder();}),44,46);
   small(item,compactBtn("⋯","Actions for "+stop.place().name(),()->stopActions(at)),44,46);put(body,item,-2);
  }
  gap(body,14);put(body,btn("+  Add destination",false,()->choosePlace(this::builder)),48);
  if(!editor.ready()){gap(body,10);put(body,text("Your allocated nights must match the travel dates.",13,INK_SOFT,false),-2);}
  if(!message.isBlank()){gap(body,10);put(body,text(message,13,INK_SOFT,false),-2);}
  footer(working?"Planning…":"View itinerary",stage!=null&&editor.ready()&&!working?this::submit:null);
 }
 void putRight(LinearLayout row,View v){row.addView(v,new LinearLayout.LayoutParams(-2,-2));}
 void stopActions(int at){
  new AlertDialog.Builder(this).setTitle(editor.stops().get(at).place().name()).setItems(new String[]{"Move earlier","Move later","Remove stop"},(d,i)->{
   if(i==2){new AlertDialog.Builder(this).setMessage("Remove this stop? Its nights will move to the nearest remaining stop.").setNegativeButton("Cancel",null).setPositiveButton("Remove",(v,w)->{editor.remove(at);builder();}).show();}
   else{editor.move(at,at+(i==0?-1:1));builder();}
  }).setNegativeButton("Close",null).show();
 }
 void submit(){
  final var api=stage;if(api==null)return;
  if(canonicalRevision==editor.revision()&&matchingGuest(viewTrip)){itinerary();return;}
  final String input;
  try{
   JSONArray stops=new JSONArray();
   for(var s:editor.stops())stops.put(new JSONObject().put("occurrenceId",s.id()).put("canonicalPlaceId",s.place().canonicalId()).put("name",s.place().name()).put("country",s.place().country()).put("coordinates",new JSONArray().put(s.place().lon()).put(s.place().lat())).put("nights",s.nights()));
   input=new JSONObject().put("id",editor.id()).put("startDate",editor.start().toString()).put("endDate",editor.end().toString()).put("travellers",editor.travellers()).put("stops",stops).toString();
  }catch(JSONException e){return;}
  final long requestedRevision=editor.revision();
  working=true;message="";builder();
  io.execute(()->{
   JSONObject trip=null;
   try{var res=api.createDraft(input);if(res.successful())trip=new JSONObject(res.body()).optJSONObject("trip");}catch(Exception ignored){}
   final JSONObject returned=trip;
   runOnUiThread(()->{if(isDestroyed())return;working=false;
    if(editor.revision()!=requestedRevision){if(screen.equals("builder"))builder();return;}
    if(!matchingGuest(returned)){message="The planner is unavailable. Your selections are still here; try again.";if(screen.equals("builder"))builder();}
    else{viewTrip=returned;canonicalRevision=requestedRevision;checkpoint();if(screen.equals("builder"))itinerary();}
   });
  });
 }
 void itinerary(){
  initialise("itinerary");header("Itinerary",viewTrip.optString("title","Your trip"),this::builder);
  put(body,text(viewTrip.optString("startDate")+" · "+viewTrip.optString("endDate"),16,NAVY,true),-2);gap(body,20);
  JSONArray days=viewTrip.optJSONArray("planItems");
  if(days!=null)for(int i=0;i<days.length();i++){JSONObject d=days.optJSONObject(i);if(d==null)continue;put(body,text("Day "+d.optInt("dayNumber")+" · "+d.optString("title"),16,NAVY,true),-2);gap(body,12);}
  if(days==null||days.length()==0)put(body,text("No itinerary days have been returned for this draft.",14,INK_SOFT,false),-2);
  accountControls(body,true);
 }
 @Override public void onBackPressed(){
  if(splashVeil!=null){finishSplash();return;}
  if(exitIncoming!=null){finishSearchPush();return;}
  if(intro!=null&&screen.equals("intro")){intro.back();return;}
  if(owner!=null&&owner.back())return;
  if(screen.equals("itinerary"))builder();else if(screen.equals("builder"))search();else super.onBackPressed();
 }
}
