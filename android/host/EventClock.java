package org.evascript.nativeui;

/** A one-shot timer. Pause freezes remaining foreground time, never catches up. */
final class EventClock {
    private long due=-1,remaining=-1;
    private int delay;
    private boolean active;
    void frame(long now,int ms,boolean keep) {
        if (keep && delay==ms && (due>=0 || remaining>=0)) return;
        delay=ms;
        due=active && ms>0 ? now+ms : -1;
        remaining=!active && ms>0 ? ms : -1;
    }
    void resume(long now) {
        if (active) return;
        active=true;
        if (remaining>=0) { due=now+remaining; remaining=-1; }
    }
    void pause(long now) {
        if (!active) return;
        active=false;
        if (due>=0) { remaining=Math.max(0,due-now); due=-1; }
    }
    long waitMs(long now) { return !active || due<0 ? -1 : Math.max(0,due-now); }
    boolean consume(long now) {
        if (waitMs(now)!=0) return false;
        due=-1; return true;
    }
}
