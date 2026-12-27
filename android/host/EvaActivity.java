package org.evascript.nativeui;

import android.app.Activity;
import android.graphics.Insets;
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
        final Engine engine=new Engine();
        final EventClock timer=new EventClock();
    }
    private Session session;
    private boolean transferred;
    private TextView notice;
    EvaSurface surface;
    @Override protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        FrameLayout root=new FrameLayout(this);
        if (Build.VERSION.SDK_INT>=35) {
            root.setOnApplyWindowInsetsListener(new View.OnApplyWindowInsetsListener(){
                @Override public WindowInsets onApplyWindowInsets(View view,WindowInsets insets) {
                    Insets safe=insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout());
                    view.setPadding(safe.left,safe.top,safe.right,safe.bottom);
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
            session=saved instanceof Session?(Session)saved:new Session();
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
