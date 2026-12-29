/* Compile independently with generated C. Do not reach into the guest heap. */
#include "eva_library.h"
#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct State {
    EvaLibrary *app;
    unsigned calls;
    unsigned char prefix;
    int invalid;
} State;

static int32_t invoke(void *user, uint32_t kind, const char *key, uint32_t k,
        const void *src, uint32_t n, void *out, uint32_t cap) {
    State *s = (State *)user;
    EvaSlice tmp;
    ++s->calls;
    assert(k == 5 && !memcmp(key, "label", 5));
    assert(cap == EVA_LIBRARY_MAX_BYTES);
    assert(eva_library_call(s->app, 0, "x", 1, NULL, 0, &tmp) == EVA_LIBRARY_BUSY);
    eva_library_destroy(s->app); /* Reentrant destruction is ignored. */
    if (s->invalid == 1) { *(unsigned char *)out = 255; return 1; }
    if (s->invalid == 2) return (int32_t)cap + 1;
    if (n >= cap) return -1;
    *(unsigned char *)out = kind ? 255 : s->prefix;
    memcpy((char *)out + 1, src, n);
    return (int32_t)n + 1;
}
static EvaLibrary *make(State *s) {
    EvaLibraryHost host = {EVA_LIBRARY_ABI, sizeof host, s, invoke, NULL};
    s->app = eva_library_create(&host);
    assert(s->app);
    return s->app;
}
static void check(EvaLibrary *app, uint32_t kind, const char *key,
                  const void *input, uint32_t n, const void *expected, uint32_t len) {
    EvaSlice got = {NULL, 0};
    assert(!eva_library_call(app, kind, key, (uint32_t)strlen(key), input, n, &got));
    assert(got.bytes == len && (!len || !memcmp(got.data, expected, len)));
    assert(!*eva_library_error(app));
}
int main(void) {
    const uint32_t max = EVA_LIBRARY_MAX_BYTES;
    const char utf[] = "\xe5\xa4\x8f\0\xf0\x9f\x92\x9a";
    EvaLibraryHost wrong = {2, sizeof wrong, NULL, NULL, NULL};
    assert(eva_library_abi() == 1 && !eva_library_create(&wrong));
    wrong.abi = 1;
    --wrong.size;
    assert(!eva_library_create(&wrong));
    State a = {NULL, 0, '+', 0}, b = {NULL, 0, '-', 0};
    EvaLibrary *left = make(&a), *right = make(&b), *bare = eva_library_create(NULL);
    check(left, 0, "total", "ABC", 3, "198", 3);
    check(left, 0, "echo", utf, 8, utf, 8);
    check(left, 0, "echo", NULL, 0, NULL, 0);
    check(right, 1, "size", utf, 8, "\x08\0", 2);
    check(right, 1, "zeros", "ABC", 3, "\0\0\0", 3);
    check(right, 1, "label", "\0\xff", 2, "\xff\0\xff", 3);
    check(bare, 0, "label", utf, 8, utf, 8);
    EvaSlice kept = {"guard", 5};
    const void *prev = kept.data;
    assert(eva_library_call(left, 0, "\0", 1, NULL, 0, &kept) == EVA_LIBRARY_BAD_INPUT);
    assert(eva_library_call(left, 0, "\xff", 1, NULL, 0, &kept) == EVA_LIBRARY_BAD_INPUT);
    assert(eva_library_call(left, 0, "x", 1, "\xf0\x90", 2, &kept) == EVA_LIBRARY_BAD_INPUT);
    assert(eva_library_call(left, 0, "x", 256, NULL, 0, &kept) == EVA_LIBRARY_BAD_INPUT);
    assert(eva_library_call(left, 0, "x", 1, NULL, 9, &kept) == EVA_LIBRARY_BAD_INPUT);
    assert(eva_library_call(left, 1, "x", 1, utf, max+1, &kept) == EVA_LIBRARY_BAD_INPUT);
    assert(eva_library_call(left, 2, "x", 1, NULL, 0, &kept) == EVA_LIBRARY_BAD_INPUT);
    assert(eva_library_call(left, 0, "size", 4, utf, 8, &kept) == EVA_LIBRARY_BAD_RESULT);
    assert(*eva_library_error(left) && kept.data == prev && kept.bytes == 5 && !a.calls);
    for (unsigned i = 0; i < 2048; ++i) {
        check(left, 0, "label", "E", 1, "+E", 2);
        check(right, 0, "label", "E", 1, "-E", 2);
    }
    assert(a.calls == 2048 && b.calls == 2049);
    unsigned char *large = (unsigned char *)malloc(max);
    assert(large);
    memset(large, 0xa3, max);
    for (unsigned i = 0; i < 140; ++i) {
        large[i] = (unsigned char)i;
        check(left, 1, "echo", large, max, large, max);
    }
    memset(large, 'a', max);
    check(left, 0, "label", large, max, large, max); /* declined */
    free(large);
    for (int bad = 1; bad <= 2; ++bad) {
        a.invalid = bad;
        assert(eva_library_call(left, 0, "label", 5, "z", 1, &kept) == EVA_LIBRARY_FAILED);
        assert(strstr(eva_library_error(left), "Invalid extension reply"));
        assert(eva_library_call(left, 0, "echo", 4, NULL, 0, &kept) == EVA_LIBRARY_FAILED);
        check(right, 0, "echo", "ok", 2, "ok", 2);
        eva_library_destroy(left);
        left = make(&a);
    }
    eva_library_destroy(left);
    eva_library_destroy(right);
    eva_library_destroy(bare);
    eva_library_destroy(NULL);
    puts("library: 4096 interleaved calls, 140 MiB recycled, 2 isolated traps");
    return 0;
}
