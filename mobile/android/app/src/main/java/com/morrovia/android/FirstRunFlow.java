package com.morrovia.android;

/** Private entry decisions; onboarding never adopts or writes a trip or account. */
final class FirstRunFlow {
 static final int SPLASH_HOLD_MS=530, SPLASH_FADE_MS=470, SEARCH_PUSH_MS=360;
 enum Entry { DIRECT, TOUR, SPLASH_TOUR, SPLASH_SEARCH }
 enum Step {
  PICK("Start with a few places","Tap a stop to see where it fits.","Preview sample route"),
  ROUTE("See how they connect","One route, in the order you’ll travel.","See the builder"),
  BUILDER("Make it your trip","Choose how long to spend at each stop.","Start planning");
  final String title,description,action;
  Step(String title,String description,String action){this.title=title;this.description=description;this.action=action;}
  Step next(){return switch(this){case PICK->ROUTE;case ROUTE->BUILDER;case BUILDER->null;};}
  boolean showRoute(){return this!=PICK;}
 }
 private FirstRunFlow(){}
 static Entry entry(boolean coldLauncher,boolean localContext,boolean seen,boolean motion){
  if(!coldLauncher||localContext)return Entry.DIRECT;
  if(!motion)return seen?Entry.DIRECT:Entry.TOUR;
  return seen?Entry.SPLASH_SEARCH:Entry.SPLASH_TOUR;
 }
 static boolean animateReveal(Step from,Step into,boolean motion){return motion&&from==Step.PICK&&into==Step.ROUTE;}
 static Step restoreStep(int index,boolean launcher,boolean localContext){
  var steps=Step.values();return launcher&&!localContext&&index>=0&&index<steps.length?steps[index]:null;
 }
}
