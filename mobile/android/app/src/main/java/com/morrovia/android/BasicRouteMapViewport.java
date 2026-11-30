package com.morrovia.android;

import com.morrovia.android.BasicRouteMapProjection.Pixel;

/** An immutable viewport onto the fitted map plane. Gesture input never extends beyond that plane. */
final class BasicRouteMapViewport {
 private static final double MIN_ZOOM=1,MAX_ZOOM=6;
 private static final View FITTED=new View(MIN_ZOOM,.5,.5);
 private BasicRouteMapViewport(){}
 static View fitted(){return FITTED;}

 record View(double zoom,double centerX,double centerY){
  View{
   if(!Double.isFinite(zoom)||zoom<MIN_ZOOM||zoom>MAX_ZOOM||
     !Double.isFinite(centerX)||!Double.isFinite(centerY))throw new IllegalArgumentException("Invalid map viewport");
   centerX=clampCenter(centerX,zoom);
   centerY=clampCenter(centerY,zoom);
  }

  View zoomAt(double factor,double xPx,double yPx,int width,int height){
   if(!validSize(width,height)||!Double.isFinite(factor)||factor<=0||
     !Double.isFinite(xPx)||!Double.isFinite(yPx))return this;
   double next=clamp(zoom*factor,MIN_ZOOM,MAX_ZOOM);
   if(next==zoom)return this;
   if(next==MIN_ZOOM)return FITTED;
   double anchorX=clamp(xPx,0,width)/width-.5,anchorY=clamp(yPx,0,height)/height-.5;
   // The point currently under the gesture is center + anchor / zoom.
   // Adjust the center against the new zoom to leave that point under it.
   return new View(next,centerX+anchorX*(1/zoom-1/next),centerY+anchorY*(1/zoom-1/next));
  }

  View panBy(double dxPx,double dyPx,int width,int height){
   if(isFitted()||!validSize(width,height)||!Double.isFinite(dxPx)||!Double.isFinite(dyPx))return this;
   double x=clampCenter(centerX-dxPx/(width*zoom),zoom),y=clampCenter(centerY-dyPx/(height*zoom),zoom);
   return x==centerX&&y==centerY?this:new View(zoom,x,y);
  }

  Pixel toScreen(Pixel pixel,int width,int height){
   if(pixel==null||!Double.isFinite(pixel.x())||!Double.isFinite(pixel.y()))
    throw new IllegalArgumentException("Invalid fitted map point");
   if(isFitted()||!validSize(width,height))return pixel;
   double x=pixel.x()*zoom+translateX(width),y=pixel.y()*zoom+translateY(height);
   if(!Double.isFinite(x)||!Double.isFinite(y))throw new IllegalArgumentException("Invalid projected map point");
   return new Pixel(x,y);
  }

  double translateX(int width){return translation(width,centerX,zoom);}
  double translateY(int height){return translation(height,centerY,zoom);}
  boolean canZoomIn(){return zoom<MAX_ZOOM;}
  boolean canZoomOut(){return zoom>MIN_ZOOM;}
  boolean isFitted(){return zoom==MIN_ZOOM;}
  boolean canPan(double dxPx,double dyPx,int width,int height){
   View next=panBy(dxPx,dyPx,width,height);
   return next!=this&&(Math.round(next.translateX(width))!=Math.round(translateX(width))||
     Math.round(next.translateY(height))!=Math.round(translateY(height)));
  }
 }
 private static boolean validSize(int width,int height){return width>0&&height>0;}
 private static double clampCenter(double center,double zoom){
  double halfVisible=.5/zoom;
  return clamp(center,halfVisible,1-halfVisible);
 }
 private static double translation(int extent,double center,double zoom){
  if(extent<=0||zoom==MIN_ZOOM)return 0;
  return clamp(extent*(.5-center*zoom),extent*(1-zoom),0);
 }
 private static double clamp(double v,double lo,double hi){return Math.min(hi,Math.max(lo,v));}
}
