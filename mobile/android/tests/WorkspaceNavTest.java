package com.morrovia.android;

import static com.morrovia.android.WorkspaceNav.*;

final class WorkspaceNavTest {
 private static int checks;
 private static void check(Object wanted,Object actual){
  if(!java.util.Objects.equals(wanted,actual))throw new AssertionError("Wanted "+wanted+" but got "+actual);
  checks++;
 }
 public static void main(String[] args){
  check(5,Tab.values().length);
  check("Overview",Tab.OVERVIEW.label);
  check("Itinerary",Tab.ITINERARY.label);
  check("Map",Tab.MAP.label);
  check("Transport",Tab.TRANSPORT.label);
  check("More",Tab.MORE.label);
  check(Tab.TRANSPORT,selected(Tab.TRANSPORT,false));
  check(Tab.MORE,selected(Tab.TRANSPORT,true));
  check(null,selected(null,true));
  check(Action.KEEP,choose(null,false,false,Tab.MORE));
  check(Action.KEEP,choose(Tab.OVERVIEW,false,false,null));
  check(Action.KEEP,choose(Tab.MAP,false,true,Tab.TRANSPORT));
  check(Action.OPEN_MORE,choose(Tab.MAP,false,false,Tab.MORE));
  check(Action.CLOSE_MORE,choose(Tab.MAP,true,false,Tab.MAP));
  check(Action.CLOSE_MORE,choose(Tab.MAP,true,false,Tab.MORE));
  check(Action.KEEP,choose(Tab.MAP,false,false,Tab.MAP));
  check(Action.SWITCH,choose(Tab.MAP,false,false,Tab.TRANSPORT));
  check(Action.SWITCH,choose(Tab.MAP,true,false,Tab.ITINERARY));
  check(Tab.OVERVIEW,back(Tab.ITINERARY,false));
  check(Tab.OVERVIEW,back(Tab.MAP,false));
  check(Tab.OVERVIEW,back(Tab.TRANSPORT,false));
  check(Tab.MAP,back(Tab.TRANSPORT,true));
  check(null,back(Tab.OVERVIEW,false));
  check(null,back(null,true));
  var saved=new DayBookmark("owner-1","trip-1","2026-11-29T08:00:01Z",4);
  check(4,saved.restore("owner-1","trip-1","2026-11-29T08:00:01Z"));
  check(0,saved.restore("owner-2","trip-1","2026-11-29T08:00:01Z"));
  check(0,saved.restore("owner-1","trip-2","2026-11-29T08:00:01Z"));
  check(0,saved.restore("owner-1","trip-1","2026-11-29T08:00:02Z"));
  System.out.println("Workspace navigation and exact-day bookmarks: "+checks+" checks passed.");
 }
}
