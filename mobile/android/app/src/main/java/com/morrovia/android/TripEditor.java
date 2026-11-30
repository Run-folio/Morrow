package com.morrovia.android;

import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/** Mutable input state. Only a server-validated canonical document becomes a trip. */
final class TripEditor {
 record Place(String canonicalId,String name,String country,double lon,double lat) {
  Place {
   if(canonicalId.isBlank()||name.isBlank()||country.isBlank()||!Double.isFinite(lon)||!Double.isFinite(lat)||Math.abs(lon)>180||Math.abs(lat)>90)
    throw new IllegalArgumentException("Use a resolved place");
  }
 }
 record Stop(String id,Place place,int nights){}
 private final String tripId;
 private final ArrayList<Stop> stops=new ArrayList<>();
 private LocalDate start,end;
 private int travellers=1;
 private boolean nightsEdited=false;
 private long revision;
 TripEditor(){tripId="trip-"+UUID.randomUUID();}
 TripEditor(String id,List<Stop> entries,LocalDate start,LocalDate end,int people,boolean edited,long revision){
  this.tripId=id;this.stops.addAll(entries);this.start=start;this.end=end;this.travellers=people;this.nightsEdited=edited;this.revision=revision;
 }
 boolean manual(){return nightsEdited;}
 long revision(){return revision;}
 String id(){return tripId;}
 List<Stop> stops(){return List.copyOf(stops);}
 LocalDate start(){return start;}
 LocalDate end(){return end;}
 int travellers(){return travellers;}
 void travellers(int by){revision++;travellers=Math.max(1,Math.min(16,travellers+by));}
 void add(Place p){if(stops.size()==24)return;revision++;stops.add(new Stop(tripId+"-stop-"+UUID.randomUUID(),p,0));if(!nightsEdited)equalise();}
 void dates(LocalDate a,LocalDate b){revision++;start=a;end=b;if(!nightsEdited)equalise();}
 int nights(){return start==null||end==null?0:(int)ChronoUnit.DAYS.between(start,end);}
 int allocated(){return stops.stream().mapToInt(Stop::nights).sum();}
 boolean ready(){return !stops.isEmpty()&&nights()>0&&nights()<=365&&allocated()==nights();}
 private void set(int i,int n){Stop old=stops.get(i);stops.set(i,new Stop(old.id(),old.place(),n));}
 private void equalise(){if(stops.isEmpty())return;int days=Math.max(0,nights()),q=days/stops.size(),r=days%stops.size();for(int i=0;i<stops.size();i++)set(i,q+(i<r?1:0));}
 void adjust(int at,int by){if(at<0||at>=stops.size())return;revision++;nightsEdited=true;set(at,Math.max(0,Math.min(365,stops.get(at).nights()+by)));}
 void move(int from,int to){if(from<0||to<0||from>=stops.size()||to>=stops.size()||from==to)return;revision++;stops.add(to,stops.remove(from));}
 void remove(int at){
  if(at<0||at>=stops.size())return;revision++;Stop removed=stops.remove(at);
  if(!nightsEdited)equalise();
  else if(!stops.isEmpty()){int next=Math.min(at,stops.size()-1);set(next,stops.get(next).nights()+removed.nights());}
 }
}
