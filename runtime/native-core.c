/* EvaScript native host boundary. The compiler appends ordinary C functions
   and a data-only literal pool. Every mutable byte belongs to one instance. */
#ifndef _DEFAULT_SOURCE
#define _DEFAULT_SOURCE 1
#endif
#ifdef EV_KERNEL
#include "eva_kernel.h"
#define EV_CONTEXT EvaKernel
#if EVA_KERNEL_ABI != 1 || EVA_KERNEL_MEMORY_BYTES != 134217728u
#error Incompatible EvaKernel header
#endif
#elif defined(EV_LIBRARY)
#include "eva_library.h"
#define EV_CONTEXT EvaLibrary
#if EVA_LIBRARY_ABI != 1 || EVA_LIBRARY_MAX_BYTES != 1048576u
#error Incompatible EvaScript library header
#endif
#else
#include "eva_native.h"
#define EV_CONTEXT EvaNative
#if EVA_NATIVE_ABI != 1
#error Incompatible EvaNative header
#endif
#endif
#include <setjmp.h>
#include <stdlib.h>
#include <string.h>
#if defined(_WIN32)
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <sys/mman.h>
#endif

#if defined(__GNUC__) || defined(__clang__)
#define EV_LOCAL static __attribute__((unused))
#else
#define EV_LOCAL static
#endif

typedef uint32_t EWord;
typedef union { EWord i; uint64_t j; double d; } ESlot;
enum { EV_MAX = 134217728, EV_STACK = 196608 };
typedef struct EV_CONTEXT EvApp;
struct EV_CONTEXT {
#ifdef EV_KERNEL
    void *user;
    EvaKernelInvoke *imports;
    int bad_range;
    uint32_t last_export;
#elif defined(EV_LIBRARY)
    EvaLibraryHost host;
#else
    EvaHost host;
    uint32_t heap;
    int ready;
#endif
    uint8_t *mem;
#if defined(_WIN32)
    uint8_t present[EV_MAX / 65536];
#endif
    jmp_buf escape;
    uint32_t budget;
    int active, failed;
    char error[512];
};

static void ev_init_pool(EvApp *);

static int32_t ev_message(EvApp *e, const char *s) {
    size_t n = strlen(s);
    if (n >= sizeof e->error) {
        n = sizeof e->error - 1;
        while (n && ((unsigned char)s[n] & 192) == 128) --n;
    }
    memcpy(e->error, s, n);
    e->error[n] = 0;
    return -1;
}
static EWord ev_trap(EvApp *e, const char *s) {
    if (!e->error[0]) ev_message(e, s);
    longjmp(e->escape, 1);
}
static void ev_enter(EvApp *e, uint32_t cost) {
    if (cost > e->budget) ev_trap(e, "EvaScript call depth exceeded");
    e->budget -= cost;
}
static uint8_t *ev_range(EvApp *e, uint64_t at, EWord n) {
    if (at > EV_MAX || n > EV_MAX - at) return NULL;
#if defined(_WIN32)
    for (uint32_t page = (uint32_t)at >> 16; ((uint64_t)page << 16) < at + n; ++page) {
        if (!e->present[page]) {
            if (!VirtualAlloc(e->mem + (page << 16), 65536, MEM_COMMIT, PAGE_READWRITE))
                return NULL;
            e->present[page] = 1;
        }
    }
#endif
    return e->mem + at;
}
static uint8_t *ev_ptr(EvApp *e, uint64_t at, EWord n) {
    uint8_t *p = ev_range(e, at, n);
    if (!p) ev_trap(e, "Invalid or unavailable EvaScript memory range");
    return p;
}
EV_LOCAL EWord ev_load(EvApp *e, uint64_t p) {
    EWord n;
    memcpy(&n, ev_ptr(e, p, 4), 4);
    return n;
}
EV_LOCAL void ev_store(EvApp *e, uint64_t p, EWord n) {
    memcpy(ev_ptr(e, p, 4), &n, 4);
}
EV_LOCAL double ev_double(EvApp *e, uint64_t p) {
    double n;
    memcpy(&n, ev_ptr(e, p, 8), 8);
    return n;
}
EV_LOCAL void ev_put_double(EvApp *e, uint64_t p, double n) {
    memcpy(ev_ptr(e, p, 8), &n, 8);
}
EV_LOCAL EWord ev_trunc(EvApp *e, double x) {
    if (!(x > -2147483649.0 && x < 2147483648.0)) ev_trap(e, "Invalid integer conversion");
    return (EWord)(int32_t)x;
}
EV_LOCAL EWord ev_div(EvApp *e, EWord a, EWord b) {
    if (!b || (a == 0x80000000u && b == 0xffffffffu)) ev_trap(e, "Invalid integer division");
    return (EWord)((int32_t)a / (int32_t)b);
}
EV_LOCAL EWord ev_rem(EvApp *e, EWord a, EWord b) {
    if (!b) ev_trap(e, "Invalid integer remainder");
    return b == 0xffffffffu ? 0 : (EWord)((int32_t)a % (int32_t)b);
}

static void ev_dispose(EvApp *e) {
    if (!e || e->active) return;
#if defined(_WIN32)
    if (e->mem) VirtualFree(e->mem, 0, MEM_RELEASE);
#else
    if (e->mem) munmap(e->mem, EV_MAX);
#endif
    free(e);
}
static EvApp *ev_create(void) {
    EvApp *e = (EvApp *)calloc(1, sizeof *e);
    if (!e) return NULL;
#if defined(_WIN32)
    e->mem = (uint8_t *)VirtualAlloc(NULL, EV_MAX, MEM_RESERVE, PAGE_READWRITE);
#else
    e->mem = (uint8_t *)mmap(NULL, EV_MAX, PROT_READ | PROT_WRITE, MAP_PRIVATE | MAP_ANONYMOUS, -1, 0);
    if (e->mem == MAP_FAILED) e->mem = NULL;
#endif
    if (!e->mem) {
        free(e);
        return NULL;
    }
    if (setjmp(e->escape)) {
        ev_dispose(e);
        return NULL;
    }
    ev_init_pool(e);
    return e;
}
