package com.morrovia.android;

import com.morrovia.android.BasicRouteMapProjection.Pixel;

final class BasicRouteMapViewportTest {
 private static int checks;
 private static void expect(boolean okay,String why){if(!okay)throw new AssertionError(why);checks++;}
 private static boolean near(double a,double b){return Math.abs(a-b)<1e-9;}

 public static void main(String[] args){
  final int w=400,h=300;
  var initial=BasicRouteMapViewport.fitted();
  expect(initial.isFitted()&&near(initial.zoom(),1)&&near(initial.centerX(),.5)&&near(initial.centerY(),.5),"Default view is the full fitted map");
  expect(initial.canZoomIn()&&!initial.canZoomOut()&&!initial.canPan(80,-60,w,h),"Fit has no pan and can only zoom in");
  expect(initial.panBy(10,10,w,h).equals(initial)&&initial.toScreen(new Pixel(140,180),w,h).equals(new Pixel(140,180)),"No padding or movement at fit");

  var first=initial.zoomAt(2,100,75,w,h);
  var anchor=first.toScreen(new Pixel(100,75),w,h);
  expect(near(anchor.x(),100)&&near(anchor.y(),75),"Zoom keeps an off-center fitted map point under the gesture");
  expect(near(first.centerX(),.375)&&near(first.centerY(),.375)&&near(first.translateX(w),-100)&&near(first.translateY(h),-75),"Expected image transform after anchored zoom");
  var second=first.zoomAt(1.5,100,75,w,h);
  anchor=second.toScreen(new Pixel(100,75),w,h);
  expect(near(anchor.x(),100)&&near(anchor.y(),75),"Successive zoom maintains the original point under the gesture");
  expect(first.canZoomIn()&&first.canZoomOut()&&!first.isFitted(),"Both scale directions available away from limits");

  var pan=first.panBy(30,-25,w,h);
  expect(near(pan.translateX(w),first.translateX(w)+30)&&near(pan.translateY(h),first.translateY(h)-25),"Positive x means the map moves right; negative y moves it up");
  var nearEast=pan.panBy(-2_000,2_000,w,h);
  expect(near(nearEast.translateX(w),-w)&&near(nearEast.translateY(h),0),"Top/right clamps reveal no blank canvas");
  expect(!nearEast.canPan(-10,10,w,h)&&nearEast.canPan(10,-10,w,h),"Clamped edge blocks only further motion");
  expect(!nearEast.canPan(.24,-.24,w,h)&&nearEast.canPan(.76,-.76,w,h),"Controls compare rounded pixel changes, not floating-point noise");

  var topLeft=initial.zoomAt(3,-9,-7,w,h);
  expect(near(topLeft.translateX(w),0)&&near(topLeft.translateY(h),0),"Out-of-frame pivot clamps without revealing outer padding");
  var far=initial.zoomAt(3,5_000,5_000,w,h);
  expect(near(far.translateX(w),-2*w)&&near(far.translateY(h),-2*h),"Opposite edge clamps with no blank space");
  var max=initial.zoomAt(Double.MAX_VALUE,200,150,w,h);
  expect(max.zoom()==6&&!max.canZoomIn()&&max.canZoomOut()&&Double.isFinite(max.translateX(w)),"Finite extreme factor remains bounded");
  expect(max.zoomAt(.001,100,75,w,h).equals(initial),"Zooming out resets exactly to fit");
  expect(BasicRouteMapViewport.fitted().equals(initial),"Explicit reset clears all zoom/pan state");

  var resized=first.toScreen(new Pixel(first.centerX()*600,first.centerY()*280),600,280);
  expect(near(resized.x(),300)&&near(resized.y(),140),"Resize retains relative geographic center");
  expect(near(nearEast.translateX(220),-220)&&near(nearEast.translateY(610),0),"Clamps are valid after independent dimension changes");
  expect(first.zoomAt(Double.NaN,80,80,w,h).equals(first)&&first.zoomAt(-2,80,80,w,h).equals(first),"Invalid factors cannot jump");
  expect(first.zoomAt(2,Double.POSITIVE_INFINITY,80,w,h).equals(first)&&first.zoomAt(2,80,Double.NaN,w,h).equals(first),"Invalid touch anchors cannot jump");
  expect(first.panBy(Double.NaN,3,w,h).equals(first)&&first.panBy(3,Double.NEGATIVE_INFINITY,w,h).equals(first),"Nonfinite pan returns the unmodified view");
  expect(first.zoomAt(2,0,0,0,h).equals(first)&&first.panBy(2,3,w,-1).equals(first)&&!first.canPan(100,100,-1,h),"Unmeasured views do not move");
  expect(near(first.translateX(-1),0)&&near(first.translateY(0),0)&&first.toScreen(new Pixel(1,2),0,0).equals(new Pixel(1,2)),"No transformation before a valid measurement");
  var extreme=first.panBy(Double.MAX_VALUE,-Double.MAX_VALUE,Integer.MAX_VALUE,Integer.MAX_VALUE);
  expect(near(extreme.translateX(2),0)&&near(extreme.translateY(2),-2),"Huge finite pans still clamp both dimensions");
  try{new BasicRouteMapViewport.View(Double.NaN,.5,.5);throw new AssertionError("Nonfinite record created");}
  catch(IllegalArgumentException expected){checks++;}
  var direct=new BasicRouteMapViewport.View(2,-10,10);
  expect(near(direct.centerX(),.25)&&near(direct.centerY(),.75),"Finite direct centers are constrained to never expose outer bounds");
  System.out.println(checks+" native route map viewport checks passed.");
 }
}
