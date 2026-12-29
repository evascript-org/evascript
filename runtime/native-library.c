/* Synchronous host bridge for ordinary EvaScript modules. */
static EWord ev_main(EvaLibrary *);
static EWord ev_input(EvaLibrary *);
static EWord ev_output(EvaLibrary *);
static EWord ev_call(EvaLibrary *, EWord, EWord, EWord);

EV_LOCAL const char *ev_z(EvaLibrary *e, EWord p) {
    for (EWord i = p; i < EV_MAX;) {
        EWord n = 65536 - (i & 65535);
        if (memchr(ev_ptr(e, i, n), 0, n)) return (const char *)e->mem + p;
        i += n;
    }
    ev_trap(e, "Unterminated library message");
    return "";
}
EV_LOCAL EWord ev_write(EvaLibrary *e, EWord p, EWord n) {
    if (e->host.write) e->host.write(e->host.user, (const char *)ev_ptr(e, p, n), n);
    return n;
}
EV_LOCAL EWord ev_stop(EvaLibrary *e, EWord code) {
    (void)code;
    return ev_trap(e, "EvaScript stopped");
}
EV_LOCAL EWord ev_invoke_host(EvaLibrary *e, EWord kind, EWord key, EWord k,
                              EWord p, EWord n, EWord dst, EWord cap) {
    if (!e->host.invoke) return (EWord)-1;
    return (EWord)e->host.invoke(e->host.user, kind, (const char *)ev_ptr(e, key, k),
        k, ev_ptr(e, p, n), n, ev_ptr(e, dst, cap), cap);
}

uint32_t eva_library_abi(void) { return EVA_LIBRARY_ABI; }
EvaLibrary *eva_library_create(const EvaLibraryHost *host) {
    if (host && (host->abi != EVA_LIBRARY_ABI || host->size < sizeof *host)) return NULL;
    EvaLibrary *e = ev_create();
    if (!e) return NULL;
    if (host) e->host = *host;
    e->active = 1;
    e->budget = EV_STACK;
    if (setjmp(e->escape)) {
        e->active = 0;
        ev_dispose(e);
        return NULL;
    }
    if (ev_main(e) != EVA_LIBRARY_ABI) {
        e->active = 0;
        ev_dispose(e);
        return NULL;
    }
    e->active = 0;
    return e;
}
int32_t eva_library_call(EvaLibrary *e, uint32_t kind, const char *method,
        uint32_t k, const void *data, uint32_t n, EvaSlice *out) {
    if (!e || e->failed) return EVA_LIBRARY_FAILED;
    if (e->active) return EVA_LIBRARY_BUSY;
    if (!out || !method || !k || k > EVA_LIBRARY_MAX_METHOD ||
        kind > EVA_LIBRARY_BYTES || (!data && n) || n > EVA_LIBRARY_MAX_BYTES)
        return ev_message(e, "Invalid library request");
    e->error[0] = 0;
    e->active = 1;
    e->budget = EV_STACK;
    if (setjmp(e->escape)) {
        e->active = 0;
        e->failed = 1;
        return EVA_LIBRARY_FAILED;
    }
    EWord base = ev_input(e);
    memcpy(ev_ptr(e, base, k), method, k);
    if (n) memcpy(ev_ptr(e, base + 256, n), data, n);
    int32_t size = (int32_t)ev_call(e, kind, k, n);
    if (size < 0) {
        e->active = 0;
        ev_message(e, size == -1 ? "Invalid library request" : "Invalid library result");
        return size;
    }
    out->data = ev_ptr(e, ev_output(e), (EWord)size);
    out->bytes = (uint32_t)size;
    e->active = 0;
    return 0;
}
const char *eva_library_error(const EvaLibrary *e) {
    return e ? e->error : "Invalid library instance";
}
void eva_library_destroy(EvaLibrary *e) { ev_dispose(e); }
