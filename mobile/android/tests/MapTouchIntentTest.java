package com.morrovia.android;

final class MapTouchIntentTest {
 private static void check(boolean yes,String reason){if(!yes)throw new AssertionError(reason);}
 public static void main(String[] args){
  var touch=new MapTouchIntent(8);
  check(!touch.canTap(),"no active touch cannot select a marker");
  touch.start(10,10);
  check(!touch.drag(16,14)&&touch.canTap(),"small jitter keeps a tap");
  check(touch.drag(20,20)&&!touch.canTap(),"crossing platform slop cancels selection");
  check(touch.drag(10,10)&&!touch.canTap(),"returning to the anchor never undoes a drag");
  touch.end();
  check(!touch.canTap(),"end clears touch");
  touch.start(10,10);touch.cancelTap();
  check(!touch.canTap(),"pinch cannot hit a leg even when it begins or ends on its pin");
  touch.end();touch.start(10,10);
  check(touch.canTap(),"later standalone tap can select the exact pin");
  check(MapTouchIntent.yieldVertical(2,7,false),"vertical drag at the map edge can scroll the page");
  check(!MapTouchIntent.yieldVertical(2,7,true),"map pans before page scrolling at magnification");
  check(!MapTouchIntent.yieldVertical(7,2,false),"slight diagonal drag remains on the map");
  System.out.println("10 basic map touch/scroll guards passed.");
 }
}
