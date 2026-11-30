package com.morrovia.android;
import java.io.*;import java.time.LocalDate;import java.util.*;
public final class DraftCheckpointTest{
 static int n; static void ok(boolean b){n++;if(!b) throw new AssertionError("failed check "+n);}
 static void corrupt(byte[] b){try{DraftCheckpoint.read(b);throw new AssertionError("invalid snapshot accepted");}catch(IOException expected){n++;}}
 public static void main(String[] args)throws Exception{
  TripEditor editor=new TripEditor();editor.add(new TripEditor.Place("tokyo","Tokyo","Japan",139.692,35.69));
  var partial=DraftCheckpoint.read(DraftCheckpoint.write(editor,null));
  ok(partial.editor().id().equals(editor.id()));ok(partial.editor().start()==null);ok(partial.canonical()==null);
  editor.add(editor.stops().get(0).place());editor.dates(LocalDate.parse("2027-03-03"),LocalDate.parse("2027-03-09"));editor.travellers(2);editor.adjust(0,1);editor.adjust(1,-1);editor.move(0,1);
  String document="guest-canonical-data";byte[] bytes=DraftCheckpoint.write(editor,document);
  var restored=DraftCheckpoint.read(bytes);var t=restored.editor();ok(t.stops().equals(editor.stops()));ok(t.start().equals(editor.start())&&t.end().equals(editor.end()));ok(t.travellers()==3);ok(restored.canonical().equals(document));ok(t.revision()==editor.revision());ok(t.ready());
  t.dates(t.start(),t.end().plusDays(1));ok(t.allocated()==6&&!t.ready()); // User's allocations are not silently rebalanced after reopening.
  ok(DraftCheckpoint.read(DraftCheckpoint.write(t,null)).canonical()==null);
  var longDraft=new TripEditor();longDraft.add(t.stops().get(0).place());longDraft.dates(LocalDate.parse("2027-01-01"),LocalDate.parse("2029-01-01"));
  ok(!longDraft.ready());ok(DraftCheckpoint.read(DraftCheckpoint.write(longDraft,null)).editor().allocated()==longDraft.allocated());
  corrupt(Arrays.copyOf(bytes,20));byte[] changed=bytes.clone();changed[10]^=1;corrupt(changed);
  byte[] extra=Arrays.copyOf(bytes,bytes.length+1);corrupt(extra);
  corrupt(new byte[4_500_001]);
  System.out.println(n+" draft checkpoint checks passed.");
 }
}
