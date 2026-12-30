/* Tiny process boundary for synthetic tests. The generated EvaScript kernel
   owns both layouts, all ticket decisions and the portable frame format. */
#include "eva_kernel.h"
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define REQUIRE(test) do { if (!(test)) { \
    fprintf(stderr, "Queue receiver check failed at line %d\n", __LINE__); exit(2); \
} } while (0)

typedef struct {
    int dispatching, count;
    int32_t event[3];
} Sink;

static int32_t deliver(void *user, EvaKernel *app, const char *module, const char *name,
                       const int32_t *args, uint32_t count, int32_t *out) {
    Sink *sink = (Sink *)user;
    REQUIRE(app && args && out && count == 3);
    REQUIRE(!strcmp(module, "host") && !strcmp(name, "deliver"));
    REQUIRE(sink->dispatching && !sink->count);
    memcpy(sink->event, args, sizeof sink->event);
    sink->count = 1;
    *out = 1;
    return 0;
}
static int32_t invoke(EvaKernel *vm, const char *name, uint32_t n, int32_t a, int32_t b) {
    int32_t args[2] = {a, b}, value = 0;
    REQUIRE(!eva_kernel_call(vm, name, n ? args : NULL, n, &value));
    REQUIRE(!*eva_kernel_error(vm));
    return value;
}
static int32_t read0(EvaKernel *vm, const char *name) {
    return invoke(vm, name, 0, 0, 0);
}
static int digit(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    if (c >= 'a' && c <= 'f') return c - 'a' + 10;
    return -1;
}
/* First line: "-" for a cold instance, otherwise the raw frame as hex.
   The length is passed through to the exported restore function. */
static int load_frame(EvaKernel *vm, const char *line) {
    size_t n = strlen(line);
    if (!strcmp(line, "-")) return 1;
    REQUIRE(n > 0 && n % 2 == 0 && n <= 128);
    uint8_t *p = eva_kernel_memory(vm, (uint32_t)read0(vm, "wire"), (uint32_t)(n / 2));
    REQUIRE(p);
    for (size_t i = 0; i < n; i += 2) {
        int high = digit(line[i]), low = digit(line[i+1]);
        REQUIRE(high >= 0 && low >= 0);
        p[i/2] = (uint8_t)(high * 16 + low);
    }
    return invoke(vm, "restore", 1, (int32_t)(n / 2), 0);
}
static void observe(EvaKernel *vm, const Sink *sink, int accepted, int first, int reply) {
    const int layout = read0(vm, "layout"), tick = read0(vm, "tick");
    const int h0 = invoke(vm, "head", 1, 0, 0), h1 = invoke(vm, "head", 1, 1, 0);
    const uint32_t size = (uint32_t)read0(vm, "frame-size");
    REQUIRE(size == 56);
    const uint8_t *p = eva_kernel_memory(vm, (uint32_t)read0(vm, "save"), size);
    REQUIRE(p);
    printf("{\"accepted\":%d,\"layout\":%d,\"tick\":%d,\"heads\":[%d,%d],\"reply\":",
           accepted, layout, tick, h0, h1);
    if (first) printf("null"); else printf("%d", reply);
    printf(",\"events\":[");
    if (sink->count) {
        printf("{\"sequence\":%d,\"lane\":%d,\"ticket\":%d}",
               (int)sink->event[0], (int)sink->event[1], (int)sink->event[2]);
    }
    printf("],\"hex\":\"");
    for (uint32_t i = 0; i < size; ++i) printf("%02x", (unsigned)p[i]);
    puts("\"}");
}
int main(void) {
    char line[160];
    Sink sink = {0, 0, {0, 0, 0}};
    const EvaKernelImport service = {"host", "deliver", 3, deliver};
    const EvaKernelHost host = {EVA_KERNEL_ABI, &sink, &service, 1};
    REQUIRE(EVA_KERNEL_ABI == 1 && eva_kernel_import_count() == 1);
    EvaKernel *vm = eva_kernel_create(&host);
    REQUIRE(vm && read0(vm, "main") == 0);
    REQUIRE(fgets(line, sizeof line, stdin));
    line[strcspn(line, "\r\n")] = 0;
    const int accepted = load_frame(vm, line);
    REQUIRE(accepted == 0 || accepted == 1);
    observe(vm, &sink, accepted, 1, 0);
    while (accepted && fgets(line, sizeof line, stdin)) {
        int reply;
        line[strcspn(line, "\r\n")] = 0;
        sink.count = 0;
        sink.dispatching = 1;
        if (!strcmp(line, "take")) {
            reply = read0(vm, "take");
        } else {
            int lane, ticket;
            char extra;
            REQUIRE(sscanf(line, "put %5d %5d%c", &lane, &ticket, &extra) == 2);
            reply = invoke(vm, "put", 2, lane, ticket);
        }
        sink.dispatching = 0;
        observe(vm, &sink, 1, 0, reply);
    }
    REQUIRE(!ferror(stdin) && fflush(stdout) == 0);
    eva_kernel_destroy(vm);
    return 0;
}
