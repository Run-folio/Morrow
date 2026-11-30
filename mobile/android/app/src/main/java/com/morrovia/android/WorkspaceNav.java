package com.morrovia.android;

/** Shared policy for the native trip dock, independent of network or Android view state. */
final class WorkspaceNav {
 enum Tab {
  OVERVIEW("Overview","overview"), ITINERARY("Itinerary","itinerary"), MAP("Map","map"),
  TRANSPORT("Transport","transport"), MORE("More","more");
  final String label,icon;
  Tab(String label,String icon){this.label=label;this.icon=icon;}
 }
 enum Action { KEEP, OPEN_MORE, CLOSE_MORE, SWITCH }
 static Tab selected(Tab screen,boolean moreOpen){
  return screen==null?null:moreOpen?Tab.MORE:screen;
 }
 static Action choose(Tab screen,boolean moreOpen,boolean busy,Tab target){
  if(screen==null||target==null||busy)return Action.KEEP;
  if(target==Tab.MORE)return moreOpen?Action.CLOSE_MORE:Action.OPEN_MORE;
  if(target==screen)return moreOpen?Action.CLOSE_MORE:Action.KEEP;
  return Action.SWITCH;
 }
 static Tab back(Tab screen,boolean fromMap){
  if(screen==Tab.TRANSPORT&&fromMap)return Tab.MAP;
  return screen==Tab.ITINERARY||screen==Tab.MAP||screen==Tab.TRANSPORT?Tab.OVERVIEW:null;
 }
 record DayBookmark(String owner,String trip,String revision,int day){
  int restore(String activeOwner,String activeTrip,String activeRevision){
   return owner.equals(activeOwner)&&trip.equals(activeTrip)&&revision.equals(activeRevision)?day:0;
  }
 }
 private WorkspaceNav(){}
}
