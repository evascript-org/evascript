package org.evascript.nativeui;

import android.app.Activity;
import android.content.Context;
import android.graphics.Insets;
import android.graphics.Rect;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowInsets;
import android.widget.FrameLayout;
import android.widget.ScrollView;
import android.widget.TextView;

/** The application, its input handlers and its display tree are native Eva output. */
public final class EvaActivity extends Activity {
    private static final class Session {
        final Engine engine;
        final EventClock timer=new EventClock();
        Session(Context app) {
            engine=new Engine(new Checkpoints(new Checkpoints.Directory(){
                @Override public java.io.File get() { return app.getNoBackupFilesDir(); }
            }));
        }
    }
    private Session session;
    private boolean transferred;
    private TextView notice;
    EvaSurface surface;
    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        FrameLayout root=new FrameLayout(this);
        root.setFocusableInTouchMode(true);
        root.setImportantForAccessibility(View.IMPORTANT_FOR_ACCESSIBILITY_NO);
        root.requestFocus();
        if (Build.VERSION.SDK_INT>=30) {
            root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener(){
                private boolean keyboard;
                @Override public WindowInsets onApplyWindowInsets(View view,WindowInsets insets) {
                    boolean now=insets.isVisible(WindowInsets.Type.ime());
                    if (Build.VERSION.SDK_INT>=35) {
                        Insets safe=insets.getInsets(WindowInsets.Type.systemBars() |
                            WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                        view.setPadding(safe.left,safe.top,safe.right,safe.bottom);
                    }
                    if (keyboard!=now) {
                        keyboard=now;
                        view.post(new Runnable() {
                            @Override public void run() {
                                View focus=getCurrentFocus();
                                if (!(focus instanceof EditorView) || surface==null || !surface.running) return;
                                if (keyboard) {
                                    focus.requestRectangleOnScreen(new Rect(0,0,focus.getWidth(),focus.getHeight()),true);
                                } else if (hasWindowFocus()) ((EditorView)focus).finishEditing();
                            }
                        });
                    }
                    return insets;
                }
            });
        }
        notice=new TextView(this);
        notice.setBackgroundColor(0xff702c38);
        notice.setTextColor(0xffffffff);
        notice.setTextSize(14);
        int p=Math.round(12*getResources().getDisplayMetrics().density);
        notice.setPadding(p,p,p,p);
        notice.setVisibility(View.GONE);
        notice.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        try {
            Object saved=getLastNonConfigurationInstance();
            session=saved instanceof Session?(Session)saved:new Session(getApplicationContext());
            surface=new EvaSurface(this,session.engine,session.timer);
            ScrollView scroll=new ScrollView(this);
            scroll.setFillViewport(true);
            scroll.setOverScrollMode(View.OVER_SCROLL_IF_CONTENT_SCROLLS);
            scroll.setVerticalScrollBarEnabled(true);
            scroll.setClipToPadding(true);
            scroll.addView(surface,new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
                ViewGroup.LayoutParams.WRAP_CONTENT));
            root.addView(scroll,ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.MATCH_PARENT);
        } catch (RuntimeException | LinkageError ex) {
            if (session!=null) { session.engine.close(); session=null; }
            problem("应用初始化失败 · "+ex.getMessage());
        }
        root.addView(notice,new FrameLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT,
            ViewGroup.LayoutParams.WRAP_CONTENT,Gravity.BOTTOM));
        setContentView(root);
    }
    void problem(String message) {
        if (message==null || message.isEmpty()) {
            if (notice.getVisibility()!=View.GONE) notice.setVisibility(View.GONE);
        } else {
            notice.setText(message); notice.setVisibility(View.VISIBLE);
        }
    }
    @Override public Object onRetainNonConfigurationInstance() {
        transferred=true;
        return session;
    }
    @Override public boolean dispatchKeyEvent(KeyEvent event) {
        View focus=getCurrentFocus();
        if (focus instanceof EditorView && event.getKeyCode()==KeyEvent.KEYCODE_ESCAPE) {
            if (event.getAction()==KeyEvent.ACTION_UP && !event.isCanceled()) ((EditorView)focus).finishEditing();
            return true;
        }
        if (surface!=null && event.getAction()==KeyEvent.ACTION_DOWN && surface.key(event)) return true;
        return super.dispatchKeyEvent(event);
    }
    @Override protected void onResume() {
        super.onResume();
        if (surface!=null) surface.startForeground();
    }
    @Override protected void onPause() {
        if (surface!=null) surface.stopForeground();
        super.onPause();
    }
    @Override protected void onDestroy() {
        if (surface!=null) surface.disconnect();
        if (!transferred && session!=null) session.engine.close();
        super.onDestroy();
    }
}
