package org.evascript.nativeui;

import android.content.Context;
import android.graphics.Rect;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.text.Editable;
import android.text.InputFilter;
import android.text.InputType;
import android.text.Spanned;
import android.text.TextWatcher;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.inputmethod.BaseInputConnection;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputConnection;
import android.view.inputmethod.InputConnectionWrapper;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.TextView;

/** A retained Android editor. Composition belongs to the IME until committed. */
final class EditorView extends EditText {
    private final EvaSurface surface;
    private final GradientDrawable field=new GradientDrawable();
    private boolean binding,pending;
    private float scale;
    Engine.Node node;
    private final Runnable send=new Runnable() {
        @Override public void run() { flush(); }
    };

    EditorView(EvaSurface owner) {
        super(owner.getContext());
        surface=owner;
        setSaveEnabled(false);
        setSaveFromParentEnabled(false);
        setImportantForAutofill(IMPORTANT_FOR_AUTOFILL_NO);
        setImportantForAccessibility(IMPORTANT_FOR_ACCESSIBILITY_YES);
        setInputType(InputType.TYPE_CLASS_TEXT);
        setSingleLine(true);
        setHorizontallyScrolling(true);
        setImeOptions(EditorInfo.IME_ACTION_DONE | EditorInfo.IME_FLAG_NO_EXTRACT_UI |
                      EditorInfo.IME_FLAG_NO_PERSONALIZED_LEARNING);
        setBackground(field);
        setIncludeFontPadding(false);
        setMinWidth(0);
        setMinHeight(0);
        setFilters(new InputFilter[]{new InputFilter() {
            @Override public CharSequence filter(CharSequence from,int start,int end,
                                                 Spanned old,int left,int right) {
                if (binding || WireText.allows(from,start,end,old,left,right)) return null;
                // Reject the entire replacement, including a selection being overwritten.
                return old.subSequence(left,right);
            }
        }});
        addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s,int start,int count,int after) {}
            @Override public void onTextChanged(CharSequence s,int start,int before,int count) {}
            @Override public void afterTextChanged(Editable s) {
                if (!binding) { pending=true; queue(); }
            }
        });
        setOnEditorActionListener(new TextView.OnEditorActionListener(){
            @Override public boolean onEditorAction(TextView view,int action,KeyEvent event) {
                if (action!=EditorInfo.IME_ACTION_DONE && (event==null ||
                    (event.getKeyCode()!=KeyEvent.KEYCODE_ENTER && event.getKeyCode()!=KeyEvent.KEYCODE_NUMPAD_ENTER)))
                    return false;
                if (event==null || event.getAction()==KeyEvent.ACTION_UP) finishEditing();
                return true;
            }
        });
    }

    @Override public InputConnection onCreateInputConnection(EditorInfo info) {
        InputConnection raw=super.onCreateInputConnection(info);
        if (raw==null) return null;
        return new InputConnectionWrapper(raw,false) {
            @Override public boolean commitText(CharSequence text,int newCursorPosition) {
                boolean ok=super.commitText(text,newCursorPosition);
                queue();
                return ok;
            }
            @Override public boolean finishComposingText() {
                boolean ok=super.finishComposingText();
                // Finishing composition can remove only spans, without a TextWatcher call.
                queue();
                return ok;
            }
        };
    }

    void queue() {
        if (pending && surface.running && isAttachedToWindow()) {
            removeCallbacks(send);
            post(send); // let Android finish updating spans and selection first
        }
    }

    void flush() {
        if (!pending || binding || !surface.running) return;
        Editable text=getText();
        if (BaseInputConnection.getComposingSpanStart(text)>=0) return;
        pending=false;
        removeCallbacks(send);
        if (node.editable() && !node.text.contentEquals(text)) surface.edit(this,text.toString());
        // A rejected input may produce no paint at all. Always reconcile it.
        reflect();
    }

    private void reflect() {
        pending=false;
        removeCallbacks(send);
        if (node.text.contentEquals(getText())) return; // preserve caret, selection and IME spans
        binding=true;
        try {
            BaseInputConnection.removeComposingSpans(getText());
            setText(node.text);
            setSelection(length());
        } finally { binding=false; }
    }

    void bind(Engine.Node next) {
        Engine.Node old=node;
        node=next;
        if (!next.editable() && hasFocus()) dismiss();
        setEnabled(!next.has(Engine.DISABLED));
        setVisibility(next.visible()?VISIBLE:INVISIBLE);
        setFocusable(next.editable());
        setFocusableInTouchMode(next.editable());
        setAlpha(isEnabled() || next.has(Engine.NO_DIM)?1f:.52f);
        if (old==null || !old.action.equals(next.action)) setHint(next.action);
        if (old==null || !old.text.equals(next.text) || !next.editable()) reflect();
        if (old==null || old.w!=next.w || old.h!=next.h || old.x!=next.x || old.y!=next.y ||
            old.size!=next.size || old.inset!=next.inset || old.radius!=next.radius) {
            scale=0;
            requestLayout();
        }
        if (old==null || old.flags!=next.flags) {
            int align=next.flags&3;
            setGravity(Gravity.CENTER_VERTICAL | (align==1?Gravity.CENTER_HORIZONTAL:
                align==2?Gravity.RIGHT:Gravity.LEFT));
            setTypeface(next.has(Engine.BOLD)?Typeface.DEFAULT_BOLD:Typeface.DEFAULT);
        }
        setTextColor(ControlView.color(next.fg,0xff183536));
        setHintTextColor(0xff657b78);
        field.setColor(ControlView.color(next.bg,0xffffffff));
        outline();
    }

    void scaleTo(float factor) {
        if (factor<=0 || factor==scale) return;
        scale=factor;
        setTextSize(TypedValue.COMPLEX_UNIT_PX,Math.max(1f,node.size*scale));
        int pad=Math.round(scale*(node.inset>0?node.inset:8));
        setPadding(pad,0,pad,0);
        field.setCornerRadius(node.radius*scale);
        outline();
    }

    private void outline() {
        if (field==null || node==null) return;
        boolean active=hasFocus() || node.has(Engine.FOCUSED);
        field.setStroke(Math.max(1,Math.round(scale*(active?2f:1f))),active?0xff007765:0xffb6cbc5);
    }

    @Override protected void onFocusChanged(boolean focused,int direction,Rect prior) {
        super.onFocusChanged(focused,direction,prior);
        outline();
        if (node!=null && !focused) queue();
    }

    private void dismiss() {
        InputMethodManager keyboard=(InputMethodManager)getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
        if (keyboard!=null) keyboard.hideSoftInputFromWindow(getWindowToken(),0);
        clearFocus();
    }

    void finishEditing() {
        clearComposingText();
        flush();
        dismiss();
    }

    @Override public boolean onKeyPreIme(int code,KeyEvent event) {
        if (code==KeyEvent.KEYCODE_BACK && hasFocus()) {
            if (event.getAction()==KeyEvent.ACTION_UP && !event.isCanceled()) finishEditing();
            return true;
        }
        return super.onKeyPreIme(code,event);
    }

    @Override public boolean performAccessibilityAction(int action,Bundle args) {
        if (action==AccessibilityNodeInfo.ACTION_SET_TEXT) {
            CharSequence value=args==null?null:
                args.getCharSequence(AccessibilityNodeInfo.ACTION_ARGUMENT_SET_TEXT_CHARSEQUENCE);
            if (!surface.running || !node.editable() ||
                (value!=null && !WireText.valid(value,true))) return false;
        }
        return super.performAccessibilityAction(action,args);
    }

    @Override public void onInitializeAccessibilityNodeInfo(AccessibilityNodeInfo info) {
        super.onInitializeAccessibilityNodeInfo(info);
        if (node==null) return;
        info.setViewIdResourceName(getContext().getPackageName()+":id/"+node.id);
        info.setEditable(node.editable());
        if (!node.editable()) info.removeAction(AccessibilityNodeInfo.AccessibilityAction.ACTION_SET_TEXT);
    }

    @Override protected void onDetachedFromWindow() {
        super.onDetachedFromWindow();
        removeCallbacks(send);
    }
}
