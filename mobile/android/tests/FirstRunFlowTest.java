package com.morrovia.android;

import static com.morrovia.android.FirstRunFlow.Entry;
import static com.morrovia.android.FirstRunFlow.Step;

final class FirstRunFlowTest {
 private static int checks;
 private static void eq(Object wanted,Object result){if(!java.util.Objects.equals(wanted,result))throw new AssertionError("Wanted "+wanted+"; got "+result);checks++;}
 public static void main(String[] args){
  eq(Entry.SPLASH_TOUR,FirstRunFlow.entry(true,false,false,true));
  eq(Entry.SPLASH_SEARCH,FirstRunFlow.entry(true,false,true,true));
  eq(Entry.TOUR,FirstRunFlow.entry(true,false,false,false));
  eq(Entry.DIRECT,FirstRunFlow.entry(true,false,true,false));
  eq(Entry.DIRECT,FirstRunFlow.entry(false,false,false,true)); // direct App Link or restored instance
  eq(Entry.DIRECT,FirstRunFlow.entry(true,true,false,true)); // an existing draft/account has priority
  eq(Step.ROUTE,Step.PICK.next());eq(Step.BUILDER,Step.ROUTE.next());eq(null,Step.BUILDER.next());
  eq(false,Step.PICK.showRoute());eq(true,Step.ROUTE.showRoute());eq(true,Step.BUILDER.showRoute());
  eq("Preview sample route",Step.PICK.action);eq("See the builder",Step.ROUTE.action);eq("Start planning",Step.BUILDER.action);
  eq(false,FirstRunFlow.animateReveal(Step.PICK,Step.ROUTE,false));
  eq(true,FirstRunFlow.animateReveal(Step.PICK,Step.ROUTE,true));
  eq(false,FirstRunFlow.animateReveal(Step.ROUTE,Step.BUILDER,true));
  eq(false,FirstRunFlow.animateReveal(null,Step.PICK,true));
  eq(1_000,FirstRunFlow.SPLASH_HOLD_MS+FirstRunFlow.SPLASH_FADE_MS);
  eq(true,FirstRunFlow.SEARCH_PUSH_MS>=330&&FirstRunFlow.SEARCH_PUSH_MS<=390);
  eq(Step.ROUTE,FirstRunFlow.restoreStep(1,true,false));
  eq(null,FirstRunFlow.restoreStep(1,false,false)); // direct callback still wins
  eq(null,FirstRunFlow.restoreStep(1,true,true)); // existing owner or draft has priority
  eq(null,FirstRunFlow.restoreStep(43,true,false));
  System.out.println(checks+" first-run motion, direct-entry and tour decisions passed.");
 }
}
