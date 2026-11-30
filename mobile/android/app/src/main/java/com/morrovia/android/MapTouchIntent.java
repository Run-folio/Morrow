package com.morrovia.android;

/** A pan, pinch or canceled sequence is never forwarded as a tap on a transport pin. */
final class MapTouchIntent {
 private final float slopSquared;
 private float startX,startY;
 private boolean tracking,moved;
 MapTouchIntent(float slop){slopSquared=slop*slop;}
 void start(float x,float y){startX=x;startY=y;tracking=true;moved=false;}
 boolean drag(float x,float y){
  float dx=x-startX,dy=y-startY;
  if(tracking&&dx*dx+dy*dy>slopSquared)moved=true;
  return tracking&&moved;
 }
 void cancelTap(){moved=true;}
 boolean canTap(){return tracking&&!moved;}
 void end(){tracking=false;moved=false;}
 static boolean yieldVertical(float dx,float dy,boolean verticalPanAvailable){
  return !verticalPanAvailable&&Math.abs(dy)>=1&&Math.abs(dy)>1.25f*Math.abs(dx);
 }
}
