/* EvaUI ABI glue for the generated application. */
static EWord ev_main(EvaNative *);
static EWord ev_click(EvaNative *, EWord);
static EWord ev_key(EvaNative *, EWord, EWord);
static EWord ev_edit(EvaNative *, EWord, EWord);
static EWord ev_restore(EvaNative *, EWord);
static EWord ev_checkpoint(EvaNative *);
static EWord ev_tick(EvaNative *);
static EWord ev_heap(EvaNative *);
static EWord ev_input(EvaNative *);
static const char *ev_z(EvaNative *e, EWord p) {
    /* The control tree supplies NUL-terminated strings. Check the bound at
       page boundaries, including strings whose bytes straddle two pages. */
    for (EWord i = p; i < EV_MAX;) {
        EWord n = 65536 - (i & 65535);
        if (memchr(ev_ptr(e, i, n), 0, n)) return (const char *)e->mem + p;
        i += n;
    }
    ev_trap(e, "Unterminated UI string");
    return "";
}
EV_LOCAL EWord ev_write(EvaNative *e, EWord p, EWord n) {
    if (e->host.write) e->host.write(e->host.user, (const char *)ev_ptr(e, p, n), n);
    return n;
}
EV_LOCAL EWord ev_stop(EvaNative *e, EWord status) {
    (void)status;
    return ev_trap(e, "EvaScript stopped");
}
static EWord ev_open(EvaNative *e, EWord title, EWord w, EWord h) {
    e->host.open(e->host.user, ev_z(e, title), (int32_t)w, (int32_t)h);
    return 0;
}
static EWord ev_paint(EvaNative *e, EWord at) {
    EWord v[15];
    memcpy(v, ev_ptr(e, at, sizeof v), sizeof v);
    EvaPaint c = {
        (int32_t)v[0], (int32_t)v[1], (int32_t)v[2], (int32_t)v[3], (int32_t)v[4], (int32_t)v[5],
        ev_z(e, v[6]), ev_z(e, v[7]), ev_z(e, v[8]), ev_z(e, v[9]),
        (int32_t)v[10], (int32_t)v[11], (int32_t)v[12], ev_z(e, v[13]), (int32_t)v[14]
    };
    e->host.paint(e->host.user, &c);
    return 0;
}
static EWord ev_frame(EvaNative *e, EWord events, EWord count, EWord delay, EWord keep, EWord copy) {
    e->host.frame(e->host.user, (int32_t)events, (int32_t)count, (int32_t)delay, (int32_t)keep, ev_z(e, copy));
    return 0;
}

void eva_native_destroy(EvaNative *e) {
    ev_dispose(e);
}
EvaNative *eva_native_create(const EvaHost *h) {
    if (!h || h->abi != EVA_NATIVE_ABI || !h->open || !h->paint || !h->frame) return NULL;
    EvaNative *e = ev_create();
    if (e) e->host = *h;
    return e;
}
const char *eva_native_error(EvaNative *e) {
    return e ? e->error : "Missing EvaNative instance";
}
uint32_t eva_native_heap(EvaNative *e) {
    /* Only read the runtime while its protected event scope is live. */
    return e && e->ready && !e->failed ? e->heap : 0;
}
static int ev_utf8(const unsigned char *s, uint32_t n) {
    for (uint32_t i = 0; i < n;) {
        uint32_t lead = s[i++];
        if (lead < 128) continue;
        if (lead < 194 || lead > 244) return 0;
        uint32_t more = lead < 224 ? 1 : lead < 240 ? 2 : 3;
        if (more > n - i) return 0;
        if ((lead == 224 && s[i] < 160) || (lead == 237 && s[i] >= 160) ||
            (lead == 240 && s[i] < 144) || (lead == 244 && s[i] >= 144)) return 0;
        while (more--) if ((s[i++] & 192) != 128) return 0;
    }
    return 1;
}
enum { EV_START, EV_CLICK, EV_TICK, EV_KEY, EV_EDIT, EV_RESTORE };
static int32_t ev_event(EvaNative *e, int op, int32_t arg, const char *data, EWord n) {
    if (!e || e->failed) return -1;
    if (e->active) return ev_message(e, "Reentrant EvaNative dispatch");
    e->error[0] = 0;
    if (op == EV_START ? e->ready : !e->ready)
        return ev_message(e, e->ready ? "Already started" : "Call start first");
    if (op == EV_KEY && (!data || !n || n > 1023 || (arg != 0 && arg != 1) || !ev_utf8((const unsigned char *)data, n)))
        return ev_message(e, "Expected 1..1023 UTF-8 bytes and repeat 0 or 1");
    if ((op == EV_EDIT || op == EV_RESTORE) && (!data || n > 1023))
        return ev_message(e, "Expected 0..1023 UTF-8 bytes");
    e->budget = EV_STACK;
    e->active = 1;
    if (setjmp(e->escape)) {
        e->active = 0;
        e->failed = 1;
        return -1;
    }
    EWord result;
    if (op == EV_START) {
        result = ev_main(e);
        e->ready = 1;
    } else if (op == EV_CLICK) result = ev_click(e, (EWord)arg);
    else if (op == EV_TICK) result = ev_tick(e);
    else {
        memcpy(ev_ptr(e, ev_input(e), n), data, n);
        if (op == EV_EDIT) result = ev_edit(e, (EWord)arg, n);
        else if (op == EV_RESTORE) result = ev_restore(e, n);
        else result = ev_key(e, n, (EWord)arg);
    }
    e->heap = ev_heap(e);
    e->active = 0;
    if ((int32_t)result < 0)
        return ev_message(e, op == EV_EDIT ? "Invalid single-line UTF-8 edit" : "Invalid UTF-8 restore or checkpoint");
    e->error[0] = 0;
    return (int32_t)result;
}
int32_t eva_native_start(EvaNative *e) { return ev_event(e, EV_START, 0, NULL, 0); }
int32_t eva_native_click(EvaNative *e, int32_t i) { return ev_event(e, EV_CLICK, i, NULL, 0); }
int32_t eva_native_tick(EvaNative *e) { return ev_event(e, EV_TICK, 0, NULL, 0); }
int32_t eva_native_key(EvaNative *e, const char *s, uint32_t n, int32_t repeat) {
    return ev_event(e, EV_KEY, repeat, s, n);
}
int32_t eva_native_edit(EvaNative *e, int32_t i, const char *s, uint32_t n) {
    return ev_event(e, EV_EDIT, i, s, n);
}
int32_t eva_native_restore(EvaNative *e, const char *s, uint32_t n) {
    return ev_event(e, EV_RESTORE, 0, s, n);
}
int32_t eva_native_checkpoint(EvaNative *e, char *dst, uint32_t capacity) {
    if (!e || e->failed) return -2;
    if (e->active || !e->ready || !dst || !capacity) {
        ev_message(e, e->active ? "Reentrant checkpoint" : !e->ready ? "Call start first" : "Missing checkpoint buffer");
        return -2;
    }
    e->error[0] = 0;
    e->budget = EV_STACK;
    e->active = 1;
    if (setjmp(e->escape)) {
        e->active = 0;
        e->failed = 1;
        return -2;
    }
    int32_t n = (int32_t)ev_checkpoint(e);
    if (n < -1 || n > 1023 || (n >= 0 && (uint32_t)n >= capacity)) {
        ev_message(e, n < 0 || n > 1023 ? "Invalid checkpoint" : "Checkpoint buffer too small");
        n = -2;
    } else if (n >= 0) {
        memcpy(dst, ev_ptr(e, ev_input(e), (EWord)n + 1), (size_t)n + 1);
    }
    e->active = 0;
    return n;
}
