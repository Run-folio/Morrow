package com.morrovia.android;

final class TourMapExampleTest {
 private static int checks;
 private static void check(boolean okay,String why){if(!okay)throw new AssertionError(why);checks++;}
 public static void main(String[] args){
  var stops=TourMapExample.stops();
  check(stops.size()==3&&stops.get(0).name().equals("Tokyo")&&stops.get(1).name().equals("Kanazawa")&&stops.get(2).name().equals("Takayama"),"Sample-only place and marker order");
  check(stops.get(0).point().longitude()==139.6917&&stops.get(0).point().latitude()==35.6895,"Tokyo coordinate");
  check(stops.get(1).point().longitude()==136.6562&&stops.get(1).point().latitude()==36.5613,"Kanazawa coordinate");
  check(stops.get(2).point().longitude()==137.2522&&stops.get(2).point().latitude()==36.1461,"Takayama coordinate");
  try{stops.clear();throw new AssertionError("Mutable example route list");}catch(UnsupportedOperationException expected){checks++;}
  var initial=TourMapExample.initial();
  check(initial.selectedIndex()==-1&&!initial.routeVisible(),"Starts without route trace or selected stop");
  var selected=initial.change(1,false);
  check(selected.selectedIndex()==1&&!selected.routeVisible(),"Chip and pin share the numbered index");
  check(selected.change(99,false)==selected&&selected.change(-2,true)==selected,"Invalid index cannot select an unrelated stop or reveal");
  check(selected.change(-1,false).equals(initial),"Whole route clears stop selection");
  var route=selected.change(1,true);
  check(route.shouldRevealFrom(selected,true)&&!route.shouldRevealFrom(selected,false),"Only reveal on explicit motion-enabled transition");
  check(!route.change(2,true).shouldRevealFrom(route,true),"Selecting another stop never restarts the route draw");
  check(!initial.shouldRevealFrom(route,true),"Hiding route does not play a reverse reveal or fade");
  check(TourMapExample.REVEAL_DELAY_MS>=300&&TourMapExample.REVEAL_DELAY_MS<=420,"Map is already visible before the dated cut’s route draw");
  check(TourMapExample.REVEAL_MS>=800&&TourMapExample.REVEAL_MS<=970,"Bounded route reveal derived from the approved cut");
  System.out.println(checks+" native onboarding example map checks passed.");
 }
}
