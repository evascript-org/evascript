/* Independent synthetic host. No Android SDK, filesystem or display imports. */
#include "eva_kernel.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define REQUIRE(x) do { if (!(x)) { fprintf(stderr,"Kernel assertion at line %d\n", __LINE__); exit(2); } } while (0)

typedef struct { int calls, fail; } Client;
static int32_t receive(void *user, EvaKernel *app, const char *module, const char *name,
                       const int32_t *args, uint32_t n, int32_t *result) {
    Client *c = (Client *)user;
    ++c->calls;
    if (n == 0) {
        REQUIRE(!args && !strcmp(module, "io") && !strcmp(name, "signal"));
        if (c->fail == 2) REQUIRE(!eva_kernel_memory(app, UINT32_MAX, 100));
        *result = -7;
        return c->fail == 1 ? 1 : 0;
    }
    REQUIRE(n == 3 && args && !strcmp(module, "draw") && !strcmp(name, "tile-\xf0\x9f\x90\xac"));
    REQUIRE(args[1] == 4);
    uint8_t *data = eva_kernel_memory(app, args[0], args[1]);
    uint8_t *caption = eva_kernel_memory(app, args[2], 10);
    REQUIRE(data && caption && !memcmp(caption, "tile \xf0\x9f\x90\xac", 10));
    memcpy(result, data, sizeof *result);
    int32_t untouched = 77;
    REQUIRE(eva_kernel_call(app, "main", NULL, 0, &untouched) < 0 && untouched == 77);
    REQUIRE(*eva_kernel_error(app));
    eva_kernel_destroy(app); /* rejected while the callback borrows the instance */
    return 0;
}
static EvaKernel *create(Client *c) {
    EvaKernelImport table[2];
    for (uint32_t i = 0; i < 2; ++i) {
        const EvaKernelSignature *s = eva_kernel_import(1 - i);
        REQUIRE(s);
        table[i].module = s->module; table[i].name = s->name;
        table[i].arity = s->arity; table[i].invoke = receive;
    }
    EvaKernelHost host = { EVA_KERNEL_ABI, c, table, 2 };
    EvaKernel *e = eva_kernel_create(&host);
    REQUIRE(e && !*eva_kernel_error(e));
    host.abi++; REQUIRE(!eva_kernel_create(&host));
    host.abi = EVA_KERNEL_ABI; host.import_count = 1; REQUIRE(!eva_kernel_create(&host));
    host.import_count = 2; ++table[0].arity; REQUIRE(!eva_kernel_create(&host));
    table[0] = table[1]; REQUIRE(!eva_kernel_create(&host));
    table[0].module = "unexpected"; REQUIRE(!eva_kernel_create(&host));
    table[0].invoke = NULL; REQUIRE(!eva_kernel_create(&host));
    memset(table, 0, sizeof table);
    memset(&host, 0, sizeof host);
    return e;
}
static int32_t call(EvaKernel *e, const char *name, uint32_t n, int32_t a, int32_t b) {
    int32_t args[2] = {a, b}, result = 77;
    int32_t rc = eva_kernel_call(e, name, n ? args : NULL, n, &result);
    if (rc) fprintf(stderr, "%s: %s\n", name, eva_kernel_error(e));
    REQUIRE(!rc && !*eva_kernel_error(e));
    return result;
}
static void trap(const char *name, int n, int a, int b, int host_failure) {
    Client c = {0, host_failure};
    EvaKernel *e = create(&c);
    int32_t args[2] = {a, b}, result = 77;
    REQUIRE(eva_kernel_call(e, name, args, n, &result) < 0 && result == 77);
    REQUIRE(*eva_kernel_error(e) && !eva_kernel_memory(e, 0, 4));
    REQUIRE(eva_kernel_call(e, "main", NULL, 0, &result) < 0 && result == 77);
    eva_kernel_destroy(e);
}
int main(void) {
    REQUIRE(!eva_kernel_create(NULL) && eva_kernel_import_count() == 2);
    REQUIRE(!eva_kernel_import(2) && !eva_kernel_export(eva_kernel_export_count()));
    REQUIRE(eva_kernel_export_count() > 10);
    int found = 0;
    for (uint32_t i = 0; i < eva_kernel_export_count(); ++i) {
        const EvaKernelSignature *f = eva_kernel_export(i);
        REQUIRE(f && !*f->module && strcmp(f->name, "signal"));
        if (!strcmp(f->name, "draw-line") && f->arity == 1) ++found;
    }
    REQUIRE(found == 1);
    Client left = {0}, right = {0};
    EvaKernel *x = create(&left), *y = create(&right);
    REQUIRE(!eva_kernel_memory(x, 0xffffffffu, 2));
    REQUIRE(!eva_kernel_memory(x, 1, 0xffffffffu) && *eva_kernel_error(x));
    REQUIRE(!eva_kernel_memory(x, EVA_KERNEL_MEMORY_BYTES, 1));
    REQUIRE(eva_kernel_memory(x, EVA_KERNEL_MEMORY_BYTES, 0) && !*eva_kernel_error(x));
    uint8_t *last = eva_kernel_memory(x, EVA_KERNEL_MEMORY_BYTES - 4, 4);
    REQUIRE(last); memset(last, 0xff, 4);
    REQUIRE(call(x, "word-at", 1, EVA_KERNEL_MEMORY_BYTES - 4, 0) == -1);
    REQUIRE(call(y, "word-at", 1, EVA_KERNEL_MEMORY_BYTES - 4, 0) == 0);
    int32_t out = 77;
    REQUIRE(eva_kernel_call(x, "missing", NULL, 0, &out) < 0);
    REQUIRE(eva_kernel_call(x, "send-line", NULL, 0, &out) < 0);
    REQUIRE(eva_kernel_call(x, "echo", NULL, 0, &out) < 0);
    REQUIRE(eva_kernel_call(x, "echo", NULL, 1, &out) < 0);
    REQUIRE(eva_kernel_call(x, "main", NULL, 0, NULL) < 0);
    REQUIRE(out == 77 && *eva_kernel_error(x));
    REQUIRE(call(x, "get-marker", 0, 0, 0) == 0); /* No automatic entry. */
    REQUIRE(call(x, "main", 0, 0, 0) == 27 && call(y, "get-marker", 0, 0, 0) == 0);
    REQUIRE(call(x, "draw-line", 1, -12345, 0) == -12345 && left.calls == 1);
    REQUIRE(call(y, "notify", 0, 0, 0) == -7 && right.calls == 1);
    REQUIRE(call(y, "get-marker", 0, 0, 0) == 0);
    REQUIRE(call(x, "wrap", 1, INT32_MAX, 0) == INT32_MIN);
    REQUIRE(call(x, "remainder", 2, INT32_MIN, -1) == 0);
    REQUIRE(call(x, "shifting", 2, 7, 35) == 7);
    REQUIRE(call(x, "overlap", 0, 0, 0) == 67305985);
    REQUIRE(call(x, "math-demo", 0, 0, 0) == -49);
    REQUIRE(call(x, "tail-loop", 2, 1000000, 0) == (int32_t)500000500000LL);
    trap("divide", 2, INT32_MIN, -1, 0);
    trap("divide", 2, 20, 0, 0);
    trap("remainder", 2, 20, 0, 0);
    trap("bad-math", 0, 0, 0, 0);
    trap("load-bad", 0, 0, 0, 0);
    trap("store-bad", 0, 0, 0, 0);
    trap("copy-bad", 0, 0, 0, 0);
    trap("fill-bad", 0, 0, 0, 0);
    trap("notify", 0, 0, 0, 1);
    trap("notify", 0, 0, 0, 2);
    trap("nest", 1, 1000000, 0, 0);
    REQUIRE(call(x, "get-marker", 0, 0, 0) == 27 && call(y, "get-marker", 0, 0, 0) == 0);
    eva_kernel_destroy(x); eva_kernel_destroy(y); eva_kernel_destroy(NULL);
    puts("Native kernel passed: exact imports, isolated memory, 11 contained traps, 1000000 tail jumps");
    return 0;
}
