/* Kernel boundary. Names are data. Only the exact imports supplied by this
   host can receive control and no host address enters the program arena. */
static EWord ev_invoke(EvaKernel *e, uint32_t id, const int32_t *argv);

void eva_kernel_destroy(EvaKernel *e) {
    if (!e || e->active) return;
    free(e->imports);
    ev_dispose(e);
}
EvaKernel *eva_kernel_create(const EvaKernelHost *h) {
    uint32_t count = eva_kernel_import_count();
    if (h ? (h->abi != EVA_KERNEL_ABI || h->import_count != count || (count && !h->imports)) : count != 0)
        return NULL;
    EvaKernel *e = ev_create();
    if (!e) return NULL;
    if (h) e->user = h->user;
    if (!count) return e;
    e->imports = (EvaKernelInvoke *)calloc(count, sizeof *e->imports);
    if (!e->imports) goto rejected;
    for (uint32_t i = 0; i < count; ++i) {
        const EvaKernelImport *entry = h->imports + i;
        if (!entry->invoke || !entry->module || !entry->name) goto rejected;
        uint32_t j = 0;
        for (; j < count; ++j) {
            const EvaKernelSignature *sig = eva_kernel_import(j);
            if (sig->arity == entry->arity && !strcmp(entry->module, sig->module) &&
                !strcmp(entry->name, sig->name)) break;
        }
        if (j == count || e->imports[j]) goto rejected;
        e->imports[j] = entry->invoke;
    }
    return e;
rejected:
    eva_kernel_destroy(e);
    return NULL;
}
const char *eva_kernel_error(EvaKernel *e) {
    return e ? e->error : "Missing EvaKernel instance";
}
uint8_t *eva_kernel_memory(EvaKernel *e, uint32_t offset, uint32_t length) {
    if (!e || e->failed) return NULL;
    uint8_t *p = ev_range(e, offset, length);
    if (!p) {
        if (e->active) e->bad_range = 1;
        ev_message(e, "Invalid or unavailable EvaScript memory range");
    } else if (!e->active) e->error[0] = 0;
    return p;
}
EV_LOCAL EWord ev_host(EvaKernel *e, uint32_t id, const int32_t *args) {
    const EvaKernelSignature *sig = eva_kernel_import(id);
    int32_t result = 0;
    int32_t status = e->imports[id](e->user, e, sig->module, sig->name, args, sig->arity, &result);
    /* Never jump over a foreign frame. A rejected callback memory range
       invalidates this dispatch even if the host ignored the NULL. */
    if (e->bad_range) ev_trap(e, "Invalid host memory access");
    e->error[0] = 0;
    if (status) ev_trap(e, "EvaKernel host call failed");
    return (EWord)result;
}
int32_t eva_kernel_call(EvaKernel *e, const char *name, const int32_t *argv,
                        uint32_t argc, int32_t *result) {
    if (!e || e->failed) return -1;
    if (e->active) return ev_message(e, "Reentrant EvaKernel dispatch");
    if (!name || !result || (argc && !argv) || argc > EVA_KERNEL_MAX_ARGS)
        return ev_message(e, "Invalid kernel call arguments");
    /* Repeated property reads are common. Cache only the integer index
       and always compare the name with the immutable descriptor. */
    uint32_t id = e->last_export;
    const EvaKernelSignature *sig = eva_kernel_export(id);
    if (!sig || strcmp(sig->name, name)) {
        id = 0;
        while ((sig = eva_kernel_export(id)) && strcmp(sig->name, name)) ++id;
        if (!sig) return ev_message(e, "Unknown kernel export");
        e->last_export = id;
    }
    if (sig->arity != argc) return ev_message(e, "Wrong kernel argument count");
    e->error[0] = 0;
    e->active = 1;
    e->budget = EV_STACK;
    if (setjmp(e->escape)) {
        e->active = 0;
        e->failed = 1;
        return -1;
    }
    *result = (int32_t)ev_invoke(e, id, argv);
    e->active = 0;
    return 0;
}
