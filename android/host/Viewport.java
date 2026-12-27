package org.evascript.nativeui;

/** One transform shared by Canvas drawing, touch positions and accessible bounds. */
final class Viewport {
    final float left,top,scale;
    final int width,height;
    // The native scene is a single coordinate system. If width permits, preserve
    // one dp per logical unit on short windows and let Android scroll vertically.
    static int preferredHeight(int width,int logicalWidth,int logicalHeight,float density) {
        if (width<=0 || logicalWidth<=0 || logicalHeight<=0) return 0;
        return (int)Math.ceil(logicalHeight*Math.min(density,(float)width/logicalWidth));
    }
    Viewport(int width,int height,int logicalWidth,int logicalHeight,float density) {
        this.width=width; this.height=height;
        scale=Math.min(1.28f*density,Math.min((float)width/logicalWidth,(float)height/logicalHeight));
        left=(width-logicalWidth*scale)*.5f;
        top=(height-logicalHeight*scale)*.5f;
    }
    float x(int x) { return left+scale*x; }
    float y(int y) { return top+scale*y; }
    int hit(Engine e,float x,float y) {
        return scale>0 ? e.hit((x-left)/scale,(y-top)/scale) : -1;
    }
}
