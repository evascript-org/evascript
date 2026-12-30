/* One process per call. Only the generated EvaLibrary knows about EVS1. */
#include "eva_library.h"
#include <stdio.h>
#include <string.h>

static void write_log(void *user, const char *s, uint32_t n) {
    (void)user;
    fwrite(s, 1, n, stdout);
}

static int32_t deliver(void *user, uint32_t kind, const char *key, uint32_t k,
                       const void *data, uint32_t n, void *dst, uint32_t cap) {
    (void)dst;
    (void)cap;
    ++*(unsigned *)user;
    if (kind != EVA_LIBRARY_TEXT || k != 6 || memcmp(key, "effect", 6)) return -1;
    fputs("effect ", stdout);
    fwrite(data, 1, n, stdout);
    putchar('\n');
    return 0;
}

static int digit(char c) {
    if (c >= '0' && c <= '9') return c - '0';
    return c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
}

int main(int argc, char **argv) {
    if (argc != 3 || eva_library_abi() != EVA_LIBRARY_ABI) return 1;
    unsigned char frame[4096];
    size_t n = strcmp(argv[2], "-") ? strlen(argv[2]) : 0;
    if (n % 2 || n > 2 * sizeof frame) return 2;
    for (size_t i = 0; i < n; i += 2) {
        int a = digit(argv[2][i]), b = digit(argv[2][i+1]);
        if (a < 0 || b < 0) return 2;
        frame[i/2] = (unsigned char)(16*a + b);
    }
    unsigned calls = 0;
    EvaLibraryHost host = {EVA_LIBRARY_ABI, sizeof host, &calls, deliver, write_log};
    EvaLibrary *app = eva_library_create(&host);
    if (!app) return 3;
    EvaSlice out = {NULL, 0};
    int32_t status = eva_library_call(app, EVA_LIBRARY_BYTES, argv[1],
        (uint32_t)strlen(argv[1]), frame, (uint32_t)(n/2), &out);
    if (status && (out.data || out.bytes)) {
        eva_library_destroy(app);
        return 4;
    }
    printf("result %d %u ", (int)status, calls);
    if (!out.bytes) putchar('-');
    for (uint32_t i = 0; i < out.bytes; ++i)
        printf("%02x", (unsigned)((const unsigned char *)out.data)[i]);
    putchar('\n');
    eva_library_destroy(app);
    return ferror(stdout) ? 5 : 0;
}
