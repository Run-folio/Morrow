package com.morrovia.android;

import java.util.List;

/** The approved onboarding example only. Never a saved trip, itinerary or rail claim. */
final class TourMapExample {
 static final int REVEAL_DELAY_MS=380, REVEAL_MS=850;
 record Stop(String name,BasicRouteMapProjection.Geo point){}
 private static final List<Stop> STOPS=List.of(
  new Stop("Tokyo",new BasicRouteMapProjection.Geo(139.6917,35.6895)),
  new Stop("Kanazawa",new BasicRouteMapProjection.Geo(136.6562,36.5613)),
  new Stop("Takayama",new BasicRouteMapProjection.Geo(137.2522,36.1461)));
 private TourMapExample(){}
 static List<Stop> stops(){return STOPS;}
 static Frame initial(){return new Frame(-1,false);}
 record Frame(int selectedIndex,boolean routeVisible){
  Frame change(int index,boolean visible){
   if(index< -1||index>=STOPS.size())return this;
   return selectedIndex==index&&routeVisible==visible?this:new Frame(index,visible);
  }
  boolean shouldRevealFrom(Frame previous,boolean motionEnabled){return motionEnabled&&routeVisible&&!previous.routeVisible;}
 }
}
