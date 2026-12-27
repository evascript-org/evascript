package org.evascript.nativeui;

import android.content.Context;
import android.graphics.Color;
import android.os.SystemClock;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.ViewGroup;
import java.util.Locale;

/** Native ViewGroup, painted in ascending Eva index order. */
final class EvaSurface extends ViewGroup implements Engine.Sink {
    final Engine engine;
    final EventClock clock;
    final EvaActivity host;
    final ControlView[] children=new ControlView[Engine.MAX_NODES];
    Viewport viewport;
    boolean running;
    int patches;
    private int pressed=-1, pointer=-1;
    private String downAction;
    private final Runnable alarm=new Runnable() {
        @Override public void run() {
            if (!running) return;
            if (clock.consume(SystemClock.uptimeMillis())) result(engine.tick());
            schedule();
        }
    };
    EvaSurface(EvaActivity host,Engine engine,EventClock clock) {
        super(host);
        this.engine=engine; this.clock=clock; this.host=host;
        setClipChildren(true);
        setSaveEnabled(false);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_NO);
        setMotionEventSplittingEnabled(false);
        engine.attach(this);
        if (engine.last==null) result(engine.start());
        else {
            host.setTitle(engine.title);
            for (int i=0;i<engine.count;i++) if (engine.nodes[i]!=null) apply(engine.nodes[i]);
            host.problem(engine.error);
        }
    }
    private void schedule() {
        removeCallbacks(alarm);
        long ms=clock.waitMs(SystemClock.uptimeMillis());
        if (running && ms>=0) postDelayed(alarm,ms);
    }
    void startForeground() {
        if (running) return;
        running=true; clock.resume(SystemClock.uptimeMillis()); schedule();
    }
    void stopForeground() {
        if (!running) return;
        running=false; clock.pause(SystemClock.uptimeMillis()); removeCallbacks(alarm);
        clearPress();
    }
    void disconnect() {
        stopForeground(); removeCallbacks(alarm); engine.attach(null);
    }
    private boolean result(int status) {
        host.problem(engine.error);
        if (status<0) { clock.frame(SystemClock.uptimeMillis(),0,false); schedule(); }
        return status>0;
    }
    boolean activate(int index) {
        if (!running || index<0 || index>=engine.count) return false;
        Engine.Node n=engine.nodes[index];
        if (n==null || !n.actionable()) return false;
        int previous=engine.commits;
        int status=engine.click(index);
        boolean accepted=result(status);
        return accepted || engine.commits!=previous;
    }
    @Override public void onFrame(Engine e,Engine.Frame f) {
        if (f.opened) {
            clearPress();
            removeAllViews();
            java.util.Arrays.fill(children,null);
            host.setTitle(e.title);
            requestLayout();
        }
        for (Engine.Node node:f.delta) apply(node);
        clock.frame(SystemClock.uptimeMillis(),f.delay,f.keep);
        schedule();
    }
    private void apply(Engine.Node node) {
        ControlView cv=children[node.index];
        if (cv==null) {
            cv=new ControlView(this);
            children[node.index]=cv;
            int pos=getChildCount();
            while (pos>0 && ((ControlView)getChildAt(pos-1)).node.index>node.index) pos--;
            cv.update(node);
            addView(cv,pos,new LayoutParams(0,0));
        } else cv.update(node);
        if (node.index==0) setBackgroundColor(ControlView.color(node.bg,0xfff5f7f8));
        if (pressed==node.index && (!node.actionable() || !node.action.equals(downAction))) clearPress();
        patches++;
    }
    @Override protected void onMeasure(int wSpec,int hSpec) {
        int w=MeasureSpec.getSize(wSpec);
        float density=getResources().getDisplayMetrics().density;
        int h=resolveSize(Viewport.preferredHeight(w,engine.width,engine.height,density),hSpec);
        setMeasuredDimension(w,h);
        Viewport last=viewport;
        viewport=new Viewport(w,h,Math.max(1,engine.width),Math.max(1,engine.height),density);
        boolean changed=last==null || last.width!=w || last.height!=h || last.scale!=viewport.scale;
        if (changed) clearPress();
        for (int i=0;i<getChildCount();i++) {
            ControlView c=(ControlView)getChildAt(i);
            Engine.Node n=c.node;
            int cw=(int)Math.ceil(viewport.x(n.x+n.w))-(int)Math.floor(viewport.x(n.x));
            int ch=(int)Math.ceil(viewport.y(n.y+n.h))-(int)Math.floor(viewport.y(n.y));
            c.measure(MeasureSpec.makeMeasureSpec(Math.max(0,cw),MeasureSpec.EXACTLY),
                      MeasureSpec.makeMeasureSpec(Math.max(0,ch),MeasureSpec.EXACTLY));
            if (changed) c.invalidate();
        }
    }
    @Override protected void onLayout(boolean changed,int x,int y,int right,int bottom) {
        for (int i=0;i<getChildCount();i++) {
            ControlView c=(ControlView)getChildAt(i);
            int l=(int)Math.floor(viewport.x(c.node.x));
            int t=(int)Math.floor(viewport.y(c.node.y));
            c.layout(l,t,l+c.getMeasuredWidth(),t+c.getMeasuredHeight());
        }
    }
    private void clearPress() {
        if (pressed>=0 && children[pressed]!=null) children[pressed].setPressed(false);
        pressed=-1;pointer=-1;downAction=null;
    }
    @Override public boolean dispatchTouchEvent(MotionEvent ev) {
        if (!running || viewport==null) return false;
        int what=ev.getActionMasked();
        if (what==MotionEvent.ACTION_DOWN) {
            clearPress();
            int i=viewport.hit(engine,ev.getX(),ev.getY());
            if (i<0) return false;
            pressed=i;pointer=ev.getPointerId(0);downAction=engine.nodes[i].action;
            children[i].setPressed(true);
            return true;
        }
        if (pressed<0) return false;
        int which=ev.findPointerIndex(pointer);
        if (which<0 || ev.getPointerCount()!=1 || what==MotionEvent.ACTION_CANCEL ||
            what==MotionEvent.ACTION_OUTSIDE ||
            viewport.hit(engine,ev.getX(which),ev.getY(which))!=pressed) {
            clearPress(); return true;
        }
        if (what==MotionEvent.ACTION_UP) {
            ControlView target=children[pressed];
            clearPress();target.performClick();
        }
        return true;
    }
    boolean key(KeyEvent ev) {
        if (!running || ev.isCtrlPressed() || ev.isAltPressed() || ev.isMetaPressed()) return false;
        String key;
        switch(ev.getKeyCode()) {
            case KeyEvent.KEYCODE_TAB: key=ev.isShiftPressed()?"Shift+Tab":"Tab";break;
            case KeyEvent.KEYCODE_ENTER: case KeyEvent.KEYCODE_NUMPAD_ENTER:
            case KeyEvent.KEYCODE_DPAD_CENTER:key="Enter";break;
            case KeyEvent.KEYCODE_SPACE:key="Space";break;
            case KeyEvent.KEYCODE_DEL:key="Backspace";break;
            case KeyEvent.KEYCODE_FORWARD_DEL:key="Delete";break;
            case KeyEvent.KEYCODE_ESCAPE:key="Escape";break;
            case KeyEvent.KEYCODE_DPAD_LEFT:key="ArrowLeft";break;
            case KeyEvent.KEYCODE_DPAD_RIGHT:key="ArrowRight";break;
            case KeyEvent.KEYCODE_DPAD_UP:key="ArrowUp";break;
            case KeyEvent.KEYCODE_DPAD_DOWN:key="ArrowDown";break;
            case KeyEvent.KEYCODE_MOVE_HOME:key="Home";break;
            case KeyEvent.KEYCODE_MOVE_END:key="End";break;
            default:
                int cp=ev.getUnicodeChar();
                if (!Character.isValidCodePoint(cp) || Character.isISOControl(cp)) return false;
                key=new String(Character.toChars(cp)).toLowerCase(Locale.ROOT);
        }
        boolean repeat=ev.getRepeatCount()>0;
        int prior=engine.commits;
        int status=engine.key(key,repeat);
        if (status==0 && engine.commits==prior && key.startsWith("Arrow")) status=engine.key(key.substring(5),repeat);
        return result(status) || prior!=engine.commits;
    }
}
