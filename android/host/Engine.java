package org.evascript.nativeui;

import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.nio.charset.CharacterCodingException;
import java.nio.charset.CharsetDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;

/** JVM-testable client of the native ABI. No Eva application rules live here. */
final class Engine implements AutoCloseable {
    static { System.loadLibrary("eva_ui"); }
    static native int machine();
    private static native long create();
    private static native byte[] dispatch(long handle, int op, int argument, byte[] key);
    private static native int snapshot(long handle,byte[] data);
    private static native void dispose(long handle);

    static final int BOLD=4, DISABLED=8, HIDDEN=16, WRAP=32, NO_DIM=64, MARKED=128, FOCUSED=256;
    static final int MAX_NODES=4096;
    static final class Node {
        final int index,kind,x,y,w,h,size,radius,flags,inset;
        final String id,text,fg,bg,action;
        Node(Packet p) {
            index=p.integer(0,MAX_NODES-1); kind=p.integer(0,4);
            x=p.integer(-65536,65536); y=p.integer(-65536,65536);
            w=p.integer(0,65536); h=p.integer(0,65536);
            id=p.string(); text=p.string(); fg=p.string(); bg=p.string();
            size=p.integer(6,256); radius=p.integer(0,256);
            flags=p.integer(0,511); action=p.string(); inset=p.integer(0,1024);
        }
        boolean has(int flag) { return (flags & flag)!=0; }
        boolean visible() { return !has(HIDDEN) && w>0 && h>0; }
        boolean actionable() { return kind==2 && visible() && !has(DISABLED); }
        boolean editable() { return kind==4 && visible() && !has(DISABLED); }
        boolean contains(double u,double v) { return u>=x && u<x+w && v>=y && v<y+h; }
    }
    static final class Frame {
        final ArrayList<Node> delta=new ArrayList<>();
        boolean opened,keep;
        String title,copy;
        int width,height,events,changes,delay;
        int[] modifiedIndices() {
            int[] values=new int[delta.size()];
            for (int i=0;i<values.length;i++) values[i]=delta.get(i).index;
            return values;
        }
    }
    interface Sink { void onFrame(Engine owner,Frame frame); }
    static final class Packet {
        final ByteBuffer b;
        final CharsetDecoder decoder=StandardCharsets.UTF_8.newDecoder();
        final int result;
        final long heap;
        final ArrayList<Frame> frames=new ArrayList<>();
        final String error;
        int written;
        int integer(int min,int max) {
            if (b.remaining()<4) throw new IllegalArgumentException("Truncated native frame");
            int v=b.getInt();
            if (v<min || v>max) throw new IllegalArgumentException("Invalid native value "+v);
            return v;
        }
        int length() {
            int n=integer(0,b.remaining());
            if (n>b.remaining()) throw new IllegalArgumentException("Truncated UTF-8 data");
            return n;
        }
        String string() {
            int n=length();
            if (n==0) return "";
            ByteBuffer view=b.slice();
            view.limit(n);
            b.position(b.position()+n);
            try { return decoder.decode(view).toString(); }
            catch (CharacterCodingException ex) { throw new IllegalArgumentException("Bad UTF-8",ex); }
        }
        Packet(byte[] input) {
            b=ByteBuffer.wrap(input).order(ByteOrder.LITTLE_ENDIAN);
            integer(0x31304e45,0x31304e45);
            result=integer(Integer.MIN_VALUE,Integer.MAX_VALUE);
            heap=integer(Integer.MIN_VALUE,Integer.MAX_VALUE)&0xffffffffL;
            Frame f=new Frame();
            for (;;) {
                int code=integer(0,4);
                if (code==0) break;
                if (code==1) {
                    if (f.opened || !f.delta.isEmpty()) throw new IllegalArgumentException("Late open");
                    f.opened=true; f.title=string();
                    f.width=integer(1,8192); f.height=integer(1,8192);
                } else if (code==2) {
                    if (f.delta.size()>=MAX_NODES*2) throw new IllegalArgumentException("Too many paints");
                    f.delta.add(new Node(this));
                } else if (code==3) {
                    f.events=integer(0,Integer.MAX_VALUE); f.changes=integer(0,MAX_NODES);
                    f.delay=integer(0,3600000); f.keep=integer(0,1)!=0;
                    f.copy=string(); frames.add(f); f=new Frame();
                } else {
                    int n=length(); written+=n; b.position(b.position()+n);
                }
            }
            error=string();
            if (b.hasRemaining() || (result<0)==error.isEmpty()) throw new IllegalArgumentException("Invalid native status");
            if (result>=0 && (f.opened || !f.delta.isEmpty())) throw new IllegalArgumentException("Incomplete native frame");
        }
    }

    private final Thread thread=Thread.currentThread();
    private long handle=create();
    private boolean busy,started;
    private final Checkpoints checkpoints;
    private final byte[] snapshotBytes=new byte[WireText.LIMIT+1];
    private Sink sink;
    final Node[] nodes=new Node[MAX_NODES];
    int count,width,height,commits;
    String title="",error="";
    long heap;
    Frame last;
    Engine() { this(null); }
    Engine(Checkpoints checkpoints) { this.checkpoints=checkpoints; }
    String notice() { return !error.isEmpty() || checkpoints==null ? error : checkpoints.notice; }
    void attach(Sink sink) { check(); this.sink=sink; }
    private void check() {
        if (thread!=Thread.currentThread()) throw new IllegalStateException("Wrong thread");
        if (busy) throw new IllegalStateException("Reentrant native invocation");
        if (handle==0) throw new IllegalStateException("Engine is closed");
    }
    private int invoke(int op,int arg,byte[] key) {
        check();
        if ((op==0)==started) throw new IllegalStateException("Unexpected engine lifecycle");
        busy=true;
        try {
            Packet p=new Packet(dispatch(handle,op,arg,key));
            heap=p.heap; error=p.error;
            // Drop any partial drawing issued before a failed operation.
            if (p.result<0) return p.result;
            if (op==0 && (p.frames.isEmpty() || !p.frames.get(0).opened))
                throw new IllegalStateException("No opening frame");
            started=true;
            for (Frame frame:p.frames) {
                if (frame.opened) {
                    Arrays.fill(nodes,null); count=0;
                    title=frame.title; width=frame.width; height=frame.height;
                }
                for (Node n:frame.delta) {
                    nodes[n.index]=n;
                    count=Math.max(count,n.index+1);
                }
                last=frame; commits++;
                if (sink!=null) sink.onFrame(this,frame);
            }
            return p.result;
        } finally { busy=false; }
    }
    int start() {
        int status=invoke(0,0,null);
        if (status>=0 && checkpoints!=null) checkpoints.open(this);
        return status;
    }
    private int event(int op,int index,byte[] payload) {
        int before=commits;
        int status=invoke(op,index,payload);
        if (status>=0 && commits!=before && checkpoints!=null) checkpoints.commit(this);
        return status;
    }
    int click(int index) { return event(1,index,null); }
    int tick() { return event(2,0,null); }
    int key(String key,boolean repeat) {
        check();
        if (key==null || key.isEmpty() || key.length()>1023) return 0;
        byte[] utf8=key.getBytes(StandardCharsets.UTF_8);
        return utf8.length<=1023 ? event(3,repeat?1:0,utf8) : 0;
    }
    int edit(int index,String value) {
        check();
        if (!WireText.valid(value,true)) { error="输入内容无效或过长"; return -1; }
        if (index<0 || index>=count || nodes[index]==null || !nodes[index].editable()) return 0;
        return event(4,index,value.getBytes(StandardCharsets.UTF_8));
    }
    int restore(String value) {
        check();
        if (!WireText.valid(value,false)) { error="存档内容无效或过长"; return -1; }
        return invoke(5,0,value.getBytes(StandardCharsets.UTF_8));
    }
    String checkpoint() throws CharacterCodingException {
        check();
        if (!started) throw new IllegalStateException("No initial frame");
        int n=snapshot(handle,snapshotBytes);
        if (n==-1) return null;
        if (n<0 || n>WireText.LIMIT || snapshotBytes[n]!=0) throw new CharacterCodingException();
        return WireText.decode(snapshotBytes,n);
    }
    int hit(double x,double y) {
        for (int i=count-1;i>=0;i--) {
            Node n=nodes[i];
            if (n!=null && (n.kind==2 || n.kind==4) && n.visible() && n.contains(x,y))
                return n.actionable() || n.editable() ? i : -1;
        }
        return -1;
    }
    @Override public void close() {
        if (handle==0) return;
        check();
        long saved=handle; handle=0; sink=null;
        dispose(saved);
    }
}
