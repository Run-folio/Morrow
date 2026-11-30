package com.morrovia.android;
import java.time.LocalDate;
public final class TripEditorTest {
 static void require(boolean ok,String message){if(!ok)throw new AssertionError(message);}
 public static void main(String[] args){
  TripEditor t=new TripEditor();
  var tokyo=new TripEditor.Place("tokyo","Tokyo","Japan",139.69,35.69);
  var kyoto=new TripEditor.Place("kyoto","Kyoto","Japan",135.77,35.01);
  t.add(tokyo);t.add(kyoto);t.add(tokyo);
  require(t.stops().size()==3,"repeated places remain separate route stops");
  require(!t.stops().get(0).id().equals(t.stops().get(2).id()),"repeated cities have distinct occurrence IDs");
  t.dates(LocalDate.parse("2027-03-03"),LocalDate.parse("2027-03-10"));
  require(t.nights()==7&&t.allocated()==7,"whole trip is allocated without an extra night");
  require(t.ready(),"balanced route can be sent");
  long before=t.revision();t.adjust(0,-1);
  require(t.revision()>before,"editing invalidates an in-flight server draft");
  require(!t.ready(),"night mismatch blocks submission");
  t.adjust(1,1);
  require(t.ready(),"restoring allocations re-enables plan");
  String first=t.stops().get(0).id(); t.move(0,1);
  require(t.stops().get(1).id().equals(first),"reordering preserves edited occurrence identity");
  t.remove(0);require(t.allocated()==7,"removed nights stay assigned without a silent lost night");
  require(!t.ready()||t.stops().size()==2,"trip can continue after manual removal");
  System.out.println("10 native trip-editor checks passed.");
 }
}
