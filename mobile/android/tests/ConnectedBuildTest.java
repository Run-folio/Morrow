package com.morrovia.android;

public final class ConnectedBuildTest {
 public static void main(String[] args){
  if(!ConnectedBuild.allowed("com.morrovia.android"))throw new AssertionError("Reviewed staging app must keep the actual live journey.");
  for(String id:new String[]{"com.morrovia.android.offlineqa","com.morrovia.android.other","com.morrovia.android.",null,""}){
   if(ConnectedBuild.allowed(id))throw new AssertionError("A parallel or unknown package may not start a connected journey.");
  }
  System.out.println("PASS reviewed connected package only; offline/unknown packages cannot request online features.");
 }
}
