package org.evascript.nativeui;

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
    final View[] children=new View[Engine.MAX_NODES];
    Viewport viewport;
    boolean running;
    int patches;
    private int pressed=-1, pointer=-1;
    private String downAction;
    private boolean editorGesture;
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
            host.problem(engine.notice());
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
        for (int i=0;i<getChildCount();i++) {
            View v=getChildAt(i);
            if (v instanceof EditorView) ((EditorView)v).queue();
        }
    }
    void stopForeground() {
        if (!running) return;
        flushEditors();
        running=false; clock.pause(SystemClock.uptimeMillis()); removeCallbacks(alarm);
        editorGesture=false;
        clearPress();
    }
    void disconnect() {
        stopForeground(); removeCallbacks(alarm); engine.attach(null);
    }
    private boolean result(int status) {
        host.problem(engine.notice());
        if (status<0) { clock.frame(SystemClock.uptimeMillis(),0,false); schedule(); }
        return status>0;
    }
    private void flushEditors() {
        for (int i=0;i<getChildCount();i++) {
            View v=getChildAt(i);
            if (v instanceof EditorView) ((EditorView)v).flush();
        }
    }
    void edit(EditorView editor,String text) {
        int i=editor.node.index;
        if (running && children[i]==editor && engine.nodes[i]==editor.node && editor.node.editable())
            result(engine.edit(i,text));
    }
    boolean activate(int index) {
        if (!running || index<0 || index>=engine.count) return false;
        flushEditors();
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
    private static Engine.Node model(View v) {
        return v instanceof EditorView?((EditorView)v).node:((ControlView)v).node;
    }
    private void apply(Engine.Node node) {
        View child=children[node.index];
        boolean input=node.kind==4;
        if (child!=null && (input!=(child instanceof EditorView) ||
                (input && !model(child).id.equals(node.id)))) {
            if (pressed==node.index) clearPress();
            removeView(child);
            child=null;
        }
        boolean created=child==null;
        if (created) {
            child=input?new EditorView(this):new ControlView(this);
            children[node.index]=child;
        }
        if (input) ((EditorView)child).bind(node);
        else ((ControlView)child).update(node);
        if (created) {
            int pos=getChildCount();
            while (pos>0 && model(getChildAt(pos-1)).index>node.index) pos--;
            addView(child,pos,new LayoutParams(0,0));
        }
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
            View c=getChildAt(i);
            Engine.Node n=model(c);
            if (c instanceof EditorView) ((EditorView)c).scaleTo(viewport.scale);
            int cw=(int)Math.ceil(viewport.x(n.x+n.w))-(int)Math.floor(viewport.x(n.x));
            int ch=(int)Math.ceil(viewport.y(n.y+n.h))-(int)Math.floor(viewport.y(n.y));
            c.measure(MeasureSpec.makeMeasureSpec(Math.max(0,cw),MeasureSpec.EXACTLY),
                      MeasureSpec.makeMeasureSpec(Math.max(0,ch),MeasureSpec.EXACTLY));
            if (changed) c.invalidate();
        }
    }
    @Override protected void onLayout(boolean changed,int x,int y,int right,int bottom) {
        for (int i=0;i<getChildCount();i++) {
            View c=getChildAt(i);
            Engine.Node n=model(c);
            int l=(int)Math.floor(viewport.x(n.x));
            int t=(int)Math.floor(viewport.y(n.y));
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
            editorGesture=false;
            int i=viewport.hit(engine,ev.getX(),ev.getY());
            if (i>=0 && children[i] instanceof EditorView) {
                editorGesture=super.dispatchTouchEvent(ev);
                return editorGesture;
            }
            View focus=findFocus();
            if (i<0) {
                if (focus instanceof EditorView) ((EditorView)focus).finishEditing();
                return false;
            }
            // Keep the IME and layout stable between DOWN and UP on a button.
            if (focus instanceof EditorView) ((EditorView)focus).flush();
            if (viewport.hit(engine,ev.getX(),ev.getY())!=i || !engine.nodes[i].actionable()) return false;
            pressed=i;pointer=ev.getPointerId(0);downAction=engine.nodes[i].action;
            children[i].setPressed(true);
            return true;
        }
        if (editorGesture) {
            if (what==MotionEvent.ACTION_CANCEL || what==MotionEvent.ACTION_UP) editorGesture=false;
            return super.dispatchTouchEvent(ev);
        }
        if (pressed<0) return false;
        int which=ev.findPointerIndex(pointer);
        if (which<0 || ev.getPointerCount()!=1 || what==MotionEvent.ACTION_CANCEL ||
            what==MotionEvent.ACTION_OUTSIDE ||
            viewport.hit(engine,ev.getX(which),ev.getY(which))!=pressed) {
            clearPress(); return true;
        }
        if (what==MotionEvent.ACTION_UP) {
            View target=children[pressed];
            clearPress();target.performClick();
        }
        return true;
    }
    boolean key(KeyEvent ev) {
        if (!running || findFocus() instanceof EditorView ||
            ev.isCtrlPressed() || ev.isAltPressed() || ev.isMetaPressed()) return false;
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
