package com.morrovia.android;

import android.app.Dialog;
import android.app.TimePickerDialog;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.ColorDrawable;
import android.text.*;
import android.view.*;
import android.view.accessibility.AccessibilityNodeInfo;
import android.widget.*;
import java.util.Locale;
import java.util.function.Consumer;

/** Native bottom sheet matching the personal plan form; no booking or location lookup. */
final class PersonalPlanForm {
 private static final int SIGNAL=0xffd01866;
 private final PlannerActivity a;
 private Dialog dialog;
 private TimePickerDialog picker;
 private EditText title,location,notes;
 private String time;
 private PersonalPlan.Fields baseline;
 PersonalPlanForm(PlannerActivity a){this.a=a;}
 boolean isOpen(){return dialog!=null;}
 PersonalPlan.Fields snapshot(){
  return dialog==null?null:new PersonalPlan.Fields(title.getText().toString(),time,location.getText().toString(),notes.getText().toString());
 }
 void dismiss(){
  if(picker!=null){picker.dismiss();picker=null;}
  if(dialog!=null){var old=dialog;dialog=null;old.dismiss();}
  title=null;location=null;notes=null;time=null;baseline=null;
 }
 void show(String day,PersonalPlan.Fields fields,boolean editing,PersonalPlan.Fields unchanged,boolean editable,Runnable close,Consumer<PersonalPlan.Fields> primary){
  dismiss();baseline=unchanged;
  dialog=new Dialog(a);dialog.requestWindowFeature(Window.FEATURE_NO_TITLE);
  dialog.setCanceledOnTouchOutside(false);dialog.setOnCancelListener(x->close.run());
  var wrap=a.stack();a.padding(wrap,20,10,18);wrap.setBackground(a.shape(PlannerActivity.WHITE,0,24));
  var grip=new View(a);grip.setBackground(a.shape(PlannerActivity.LINE,0,2));
  var gripParams=new LinearLayout.LayoutParams(a.dp(38),a.dp(4));gripParams.gravity=Gravity.CENTER_HORIZONTAL;wrap.addView(grip,gripParams);
  var heading=a.row();var top=a.text(editable?(editing?"Edit your plan":"Add your own"):"Review personal plan",24,PlannerActivity.NAVY,true);top.setAccessibilityHeading(true);a.stretch(heading,top);
  var cross=new ImageButton(a);cross.setBackgroundColor(Color.TRANSPARENT);cross.setContentDescription("Close personal plan");
  icon(cross,"personal_plan_close");a.padding(cross,12,12,12);a.listen(cross,close);a.small(heading,cross,44,44);
  a.put(wrap,heading,-2);a.put(wrap,a.text(day,13,PlannerActivity.INK_SOFT,false),-2);
  a.gap(wrap,18);
  var content=a.stack();var scroll=new ScrollView(a);scroll.setFillViewport(false);scroll.addView(content);
  a.put(wrap,scroll,-2);
  time=fields.startsAt();
  title=input(content,"Title","Add a title",fields.title(),PersonalPlan.TITLE,false,editable);
  label(content,"Start time");var start=a.btn(time.isEmpty()?"Choose time":time,false,editable?()->{
   int h=time.isEmpty()?12:Integer.parseInt(time.substring(0,2)), m=time.isEmpty()?0:Integer.parseInt(time.substring(3));
   picker=new TimePickerDialog(a,(v,hour,minute)->{
    time=String.format(Locale.ROOT,"%02d:%02d",hour,minute);
    var b=content.findViewWithTag("personal-plan-start");if(b instanceof TextView t){t.setText(time);t.setContentDescription("Start time "+time);}
    var save=wrap.findViewWithTag("personal-plan-save");if(save!=null)enabled(save,valid());
   },h,m,true);picker.show();
  }:null);
  start.setGravity(Gravity.CENTER_VERTICAL|Gravity.START);
  if(editable&&editing){
   var chevron=a.asset("transport/chevron-down.png").getDrawable();
   if(chevron!=null){chevron.setBounds(0,0,a.dp(12),a.dp(12));start.setCompoundDrawablesRelative(null,null,chevron,null);}
  }
  start.setTag("personal-plan-start");start.setContentDescription(time.isEmpty()?"Choose start time":"Start time "+time);
  a.put(content,start,-2);a.gap(content,10);
  location=input(content,"Location (optional)","Add a place",fields.location(),PersonalPlan.LOCATION,false,editable);
  notes=input(content,"Notes (optional)","Add a note",fields.notes(),PersonalPlan.NOTES,true,editable);
  if(editable&&primary!=null){
   var action=a.row();action.setTag("personal-plan-save");
   String label=editing?"Save changes":"Save to itinerary";
   var name=a.text(label,16,PlannerActivity.WHITE,true);name.setGravity(Gravity.CENTER);
   name.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);a.stretch(action,name);
   var arrow=new ImageView(a);icon(arrow,"personal_plan_next");arrow.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);a.small(action,arrow,17,17);
   a.padding(action,14,11,11);action.setContentDescription(label);
   action.setAccessibilityDelegate(new View.AccessibilityDelegate(){
    @Override public void onInitializeAccessibilityNodeInfo(View host,AccessibilityNodeInfo info){
     super.onInitializeAccessibilityNodeInfo(host,info);info.setClassName(Button.class.getName());
    }
   });
   a.listen(action,()->{if(valid())primary.accept(snapshot());});
   a.gap(content,10);a.put(content,action,53);enabled(action,valid());
   TextWatcher watch=new TextWatcher(){
    public void beforeTextChanged(CharSequence s,int x,int y,int z){}
    public void onTextChanged(CharSequence s,int x,int y,int z){enabled(action,valid());}
    public void afterTextChanged(Editable e){}
   };
   title.addTextChangedListener(watch);location.addTextChangedListener(watch);notes.addTextChangedListener(watch);
  }
  wrap.setFocusableInTouchMode(true);wrap.requestFocus();
  dialog.setContentView(wrap);dialog.show();
  var w=dialog.getWindow();
  if(w!=null){
   w.setBackgroundDrawable(new ColorDrawable(Color.TRANSPARENT));w.setDimAmount(.32f);w.setGravity(Gravity.BOTTOM);
   w.setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE|WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_HIDDEN);
   w.setLayout(WindowManager.LayoutParams.MATCH_PARENT,WindowManager.LayoutParams.WRAP_CONTENT);
  }
 }
 private boolean valid(){
  try{return !snapshot().canonical().equals(baseline);}catch(RuntimeException invalid){return false;}
 }
 private void enabled(View action,boolean enabled){
  action.setEnabled(enabled);action.setBackground(a.shape(enabled?SIGNAL:0xfff4f2f8,enabled?0:PlannerActivity.LINE,14));
  if(action instanceof LinearLayout l){
   ((TextView)l.getChildAt(0)).setTextColor(enabled?PlannerActivity.WHITE:PlannerActivity.INK_SOFT);
   l.getChildAt(1).setVisibility(enabled?View.VISIBLE:View.INVISIBLE);
  }
 }
 private void label(LinearLayout parent,String label){a.put(parent,a.text(label,13,PlannerActivity.NAVY,true),-2);a.gap(parent,6);}
 private EditText input(LinearLayout p,String name,String hint,String value,int max,boolean multi,boolean editable){
  label(p,name);
  var view=new EditText(a);view.setId(View.generateViewId());((TextView)p.getChildAt(p.getChildCount()-2)).setLabelFor(view.getId());
  view.setSingleLine(!multi);view.setInputType(InputType.TYPE_CLASS_TEXT|InputType.TYPE_TEXT_FLAG_CAP_SENTENCES|(multi?InputType.TYPE_TEXT_FLAG_MULTI_LINE:0));
  view.setSaveEnabled(false);view.setMaxLines(multi?4:1);view.setMinHeight(a.dp(46));view.setTextSize(14);
  view.setTypeface(new Typeface.Builder(a.getAssets(),"Geist-Variable.ttf").setFontVariationSettings("'wght' 500").build());
  view.setTextColor(PlannerActivity.NAVY);view.setHintTextColor(PlannerActivity.INK_SOFT);
  view.setHint(hint);view.setFilters(new InputFilter[]{new InputFilter.LengthFilter(max)});view.setText(value);
  view.setBackground(a.shape(PlannerActivity.WHITE,PlannerActivity.LINE,12));a.padding(view,13,9,9);view.setEnabled(editable);
  a.put(p,view,-2);a.gap(p,10);return view;
 }
 private void icon(ImageView view,String name){
  int res=a.getResources().getIdentifier(name,"drawable",a.getPackageName());
  if(res!=0)view.setImageResource(res);
 }
}
