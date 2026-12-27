package org.evascript.nativeui;

import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Typeface;
import android.text.Layout;
import android.text.StaticLayout;
import android.text.TextPaint;
import android.view.View;
import android.view.accessibility.AccessibilityEvent;
import android.view.accessibility.AccessibilityNodeInfo;

/** One retained Android display list per painted EvaUI node. */
final class ControlView extends View {
    private final EvaSurface surface;
    private final Paint fill=new Paint(Paint.ANTI_ALIAS_FLAG);
    private final TextPaint ink=new TextPaint(Paint.ANTI_ALIAS_FLAG | Paint.SUBPIXEL_TEXT_FLAG);
    private StaticLayout lines;
    private float textX,baseline;
    private int paper;
    private String accessibilityId;
    Engine.Node node;

    ControlView(EvaSurface surface) {
        super(surface.getContext());
        this.surface=surface;
        setSaveEnabled(false);
        setSoundEffectsEnabled(false);
        setImportantForAutofill(IMPORTANT_FOR_AUTOFILL_NO);
        setDefaultFocusHighlightEnabled(false);
    }

    static int color(String s,int fallback) {
        if (s==null || s.isEmpty()) return fallback;
        if (s.length()==4 && s.charAt(0)=='#')
            s="#"+s.charAt(1)+s.charAt(1)+s.charAt(2)+s.charAt(2)+s.charAt(3)+s.charAt(3);
        try { return Color.parseColor(s); }
        catch (IllegalArgumentException ignored) { return fallback; }
    }

    void update(Engine.Node next) {
        Engine.Node old=node;
        node=next;
        boolean button=node.kind==2;
        boolean enabled=!node.has(Engine.DISABLED);
        if (old==null || !old.id.equals(next.id)) {
            accessibilityId=getContext().getPackageName()+":id/"+(next.id.isEmpty()?"node_"+next.index:next.id);
        }
        setVisibility(node.visible()?VISIBLE:INVISIBLE);
        setImportantForAccessibility(button || !node.text.isEmpty()
                ? IMPORTANT_FOR_ACCESSIBILITY_YES : IMPORTANT_FOR_ACCESSIBILITY_NO);
        setEnabled(enabled);
        setClickable(button);
        setFocusable(button && enabled && node.visible());
        setAlpha(enabled || node.has(Engine.NO_DIM)?1f:.52f);
        paper=color(node.bg,Color.TRANSPARENT);
        ink.setColor(color(node.fg,0xff183536));
        ink.setTypeface(node.has(Engine.BOLD)?Typeface.DEFAULT_BOLD:Typeface.DEFAULT);
        ink.setTextSize(node.size);
        ink.setTextScaleX(1f);
        ink.setTextAlign(Paint.Align.LEFT);
        lines=null;
        int align=node.flags&3;
        int space=node.w-2*node.inset;
        if (!node.text.isEmpty() && space>0) {
            if (node.has(Engine.WRAP) || node.text.indexOf('\n')>=0) {
                Layout.Alignment alignment=align==1 ? Layout.Alignment.ALIGN_CENTER :
                    align==2 ? Layout.Alignment.ALIGN_OPPOSITE : Layout.Alignment.ALIGN_NORMAL;
                lines=StaticLayout.Builder.obtain(node.text,0,node.text.length(),ink,space)
                    .setAlignment(alignment).setIncludePad(false)
                    .setBreakStrategy(Layout.BREAK_STRATEGY_SIMPLE)
                    .setHyphenationFrequency(Layout.HYPHENATION_FREQUENCY_NONE).build();
            } else {
                ink.setTextAlign(align==1?Paint.Align.CENTER:align==2?Paint.Align.RIGHT:Paint.Align.LEFT);
                textX=align==1?node.w*.5f:align==2?node.w-node.inset:node.inset;
                baseline=(node.h-ink.ascent()-ink.descent())*.5f;
            }
        }
        if (old==null || old.w!=node.w || old.h!=node.h || old.x!=node.x || old.y!=node.y) requestLayout();
        if (old!=null && !old.text.equals(node.text) && isAttachedToWindow())
            sendAccessibilityEvent(AccessibilityEvent.TYPE_WINDOW_CONTENT_CHANGED);
        invalidate();
    }

    @Override public CharSequence getAccessibilityClassName() {
        return node!=null && node.kind==2?"android.widget.Button":"android.widget.TextView";
    }
    @Override public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
        super.onInitializeAccessibilityNodeInfo(info);
        if (node==null) return;
        info.setClassName(getAccessibilityClassName());
        info.setViewIdResourceName(accessibilityId);
        info.setText(node.text);
        info.setEnabled(isEnabled());
        info.setClickable(node.kind==2);
        if (!node.actionable()) info.removeAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_CLICK);
    }
    @Override public boolean performClick() {
        if (node==null || !node.actionable() || !surface.running || !isShown()) return false;
        super.performClick();
        return surface.activate(node.index);
    }
    @Override public void setPressed(boolean value) {
        super.setPressed(value); invalidate();
    }
    @Override protected void onDraw(Canvas c) {
        Engine.Node n=node;
        Viewport vp=surface.viewport;
        if (n==null || vp==null || !n.visible() || vp.scale<=0) return;
        int save=c.save();
        c.translate(vp.x(n.x)-getLeft(),vp.y(n.y)-getTop());
        c.scale(vp.scale,vp.scale);
        c.clipRect(0,0,n.w,n.h);
        fill.setStyle(Paint.Style.FILL);
        fill.setColor(paper);
        if (Color.alpha(paper)!=0) c.drawRoundRect(0,0,n.w,n.h,n.radius,n.radius,fill);
        if (isPressed() && n.actionable()) {
            fill.setColor(0x24114448);
            c.drawRoundRect(0,0,n.w,n.h,n.radius,n.radius,fill);
        }
        if (!n.text.isEmpty() && n.w>n.inset*2) {
            int textSave=c.save();
            c.clipRect(n.inset,0,n.w-n.inset,n.h);
            if (lines!=null) {
                c.translate(n.inset,(n.h-lines.getHeight())*.5f);
                lines.draw(c);
            } else c.drawText(n.text,textX,baseline,ink);
            c.restoreToCount(textSave);
        }
        if (n.has(Engine.MARKED)) {
            fill.setColor(0xff14b888);
            c.drawCircle(n.w-5,5,3,fill);
        }
        if ((n.has(Engine.FOCUSED) || isFocused()) && n.w>8 && n.h>8) {
            fill.setStyle(Paint.Style.STROKE); fill.setStrokeWidth(2);
            fill.setColor(0xffffffff);
            c.drawRoundRect(1,1,n.w-1,n.h-1,n.radius,n.radius,fill);
            fill.setColor(0xff168973);
            c.drawRoundRect(3,3,n.w-3,n.h-3,Math.max(0,n.radius-2),Math.max(0,n.radius-2),fill);
        }
        c.restoreToCount(save);
    }
}
