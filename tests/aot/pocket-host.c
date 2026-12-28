/* Offline, little-endian ABI receiver. No task rules or control IDs.
   Inputs are pairs of instance and operation, control index and raw bytes.
   Return the complete callback stream and a checkpoint after every call. */
#include "eva_native.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define CHECK(x) do { if (!(x)) { fprintf(stderr, "pocket host line %d: %s\n", __LINE__, #x); exit(2); } } while (0)
static FILE *out;
static void word(int32_t x) { CHECK(fwrite(&x, 4, 1, out) == 1); }
static void text(const char *p) { CHECK(p && fputs(p, out) >= 0 && fputc(0, out) == 0); }
static void opened(void *user, const char *title, int32_t w, int32_t h) {
    (void)user;
    word(1); word(w); word(h); text(title);
}
static void painted(void *user, const EvaPaint *p) {
    (void)user;
    word(2); word(p->index); word(p->kind); word(p->x); word(p->y); word(p->w); word(p->h);
    text(p->id); text(p->text); text(p->fg); text(p->bg);
    word(p->size); word(p->radius); word(p->flags); text(p->action); word(p->inset);
}
static void framed(void *user, int32_t events, int32_t changes, int32_t delay, int32_t keep, const char *copy) {
    (void)user;
    word(3); word(events); word(changes); word(delay); word(keep); text(copy);
}
static void snapshot(EvaNative *app) {
    char buf[1026], guard[1026];
    memset(guard, 'Z', sizeof guard);
    memcpy(buf, guard, sizeof buf);
    int32_t n = eva_native_checkpoint(app, buf + 1, 1024);
    CHECK(n >= -1 && n <= 1023 && buf[0] == 'Z' && buf[1025] == 'Z');
    word(n);
    if (n < 0) { CHECK(!memcmp(buf, guard, sizeof buf)); return; }
    CHECK(buf[n+1] == 0 && strlen(buf+1) == (size_t)n && buf[n+2] == 'Z');
    text(buf+1);
    /* A buffer with no room for the terminator must stay untouched. */
    CHECK(eva_native_checkpoint(app, guard+1, (uint32_t)n) == -2);
    for (size_t i = 0; i < sizeof guard; ++i) CHECK(guard[i] == 'Z');
    CHECK(eva_native_checkpoint(app, guard+1, (uint32_t)n+1) == n);
    CHECK(!memcmp(buf, guard, sizeof buf));
}
int main(void) {
    FILE *in = fopen("calls.bin", "rb");
    out = fopen("native.bin", "wb");
    CHECK(in && out);
    EvaNative *apps[2] = {NULL, NULL};
    EvaHost host = {EVA_NATIVE_ABI, NULL, opened, painted, framed, NULL};
    int32_t h[4];
    size_t got;
    while ((got = fread(h, 1, sizeof h, in)) != 0) {
        CHECK(got == sizeof h && h[0] >= 0 && h[0] < 2);
        int32_t id = h[0], op = h[1], index = h[2], result;
        uint32_t n = (uint32_t)h[3];
        char data[1024];
        CHECK(n <= sizeof data && fread(data, 1, n, in) == n);
        EvaNative *app = apps[id];
        if (op == 0) {
            if (app) eva_native_destroy(app);
            app = apps[id] = eva_native_create(&host);
            CHECK(app && eva_native_checkpoint(app, data, sizeof data) == -2);
            result = eva_native_start(app);
        } else {
            CHECK(app && op >= 1 && op <= 3);
            if (op == 1) result = eva_native_click(app, index);
            else if (op == 2) result = eva_native_edit(app, index, data, n);
            else result = eva_native_restore(app, data, n);
        }
        CHECK((result < 0) == (*eva_native_error(app) != 0));
        word(4); word(id); word(result); word((int32_t)eva_native_heap(app));
        snapshot(app);
    }
    CHECK(feof(in) && !ferror(in));
    CHECK(fclose(in) == 0 && fclose(out) == 0);
    for (int i = 0; i < 2; ++i) if (apps[i]) eva_native_destroy(apps[i]);
    return 0;
}
