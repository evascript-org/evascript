/* Public ABI test. Run with node tests/aot/android.cjs <eva> --edit-only. */
#include "eva_native.h"
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define CHECK(x) do { if (!(x)) { fprintf(stderr,"Edit assertion at line %d: %s\n",__LINE__,#x); exit(2); } } while (0)
typedef struct {
    EvaNative *app;
    int entry, note, reset, flags, frames, changes;
    char text[1024], other[1024];
} Session;

static void opened(void *user, const char *title, int32_t w, int32_t h) {
    Session *s = user;
    CHECK(!strcmp(title, "Edit") && w == 280 && h == 192 && !s->frames);
}
static void painted(void *user, const EvaPaint *c) {
    Session *s = user;
    if (!strcmp(c->id, "entry")) {
        CHECK(c->kind == 4 && !strcmp(c->action, "Name 🐬") && strlen(c->text) < sizeof s->text);
        s->entry = c->index;
        s->flags = c->flags;
        strcpy(s->text, c->text);
    } else if (!strcmp(c->id, "note")) {
        CHECK(c->kind == 4 && !strcmp(c->action, "Note") && strlen(c->text) < sizeof s->other);
        s->note = c->index;
        strcpy(s->other, c->text);
    } else if (c->kind == 2) s->reset = c->index;
}
static void framed(void *user, int32_t events, int32_t changes, int32_t delay, int32_t keep, const char *copy) {
    Session *s = user;
    CHECK(events == s->frames && !delay && !keep && !strcmp(copy, "copy only"));
    if (events <= 1) {
        char guard[1024] = "unchanged";
        CHECK(eva_native_edit(s->app, s->entry, "x", 1) == -1);
        CHECK(eva_native_restore(s->app, "x", 1) == -1);
        CHECK(eva_native_checkpoint(s->app, guard, sizeof guard) == -2 && !strcmp(guard, "unchanged"));
    }
    ++s->frames;
    s->changes = changes;
}
static void start(Session *s) {
    EvaHost host = { EVA_NATIVE_ABI, s, opened, painted, framed, NULL };
    char guard[1024] = "unchanged";
    memset(s, 0, sizeof *s);
    s->app = eva_native_create(&host);
    CHECK(s->app && eva_native_edit(s->app, 1, "x", 1) == -1 && eva_native_restore(s->app, "x", 1) == -1);
    CHECK(eva_native_checkpoint(s->app, guard, sizeof guard) == -2 && !strcmp(guard, "unchanged"));
    CHECK(eva_native_start(s->app) == 0 && !*eva_native_error(s->app));
    CHECK(s->frames == 1 && s->entry == 1 && s->note == 2 && s->reset == 3);
}
static void checkpoint(Session *s, const char *expected) {
    char dst[1025];
    size_t n = strlen(expected);
    memset(dst, 0x5a, sizeof dst);
    CHECK(eva_native_checkpoint(s->app, dst, (uint32_t)n+1) == (int32_t)n);
    CHECK(!memcmp(dst, expected, n+1) && dst[n+1] == 0x5a && !*eva_native_error(s->app));
}
static void unchanged(Session *s, uint32_t capacity, int status) {
    char dst[1024], old[1024];
    memset(old, 0x5a, sizeof old);
    memcpy(dst, old, sizeof old);
    CHECK(eva_native_checkpoint(s->app, dst, capacity) == status);
    CHECK(!memcmp(dst, old, sizeof old));
    CHECK((*eva_native_error(s->app) != 0) == (status == -2));
}
static void mode(Session *s, const char *k) {
    CHECK(eva_native_key(s->app, k, 1, 0) == 1);
}
static void invalid(Session *s) {
    const char *bad[] = {"a\0b", "\x80", "\xc0\x80", "\xe0\x9f\xbf", "\xed\xa0\x80", "\xf0\x8f\xbf\xbf",
                         "\xf4\x90\x80\x80", "\xf5\x80\x80\x80", "\xff", "\xe2\x80", "\xf0\x9f\x90", "x\xc2x"};
    EvaNative *e = s->app;
    int before = s->frames;
    uint32_t heap = eva_native_heap(e);
    for (size_t i = 0; i < sizeof bad / sizeof *bad; ++i) {
        uint32_t n = i ? (uint32_t)strlen(bad[i]) : 3;
        CHECK(eva_native_edit(e, s->entry, bad[i], n) == -1 && *eva_native_error(e));
        CHECK(eva_native_restore(e, bad[i], n) == -1 && *eva_native_error(e));
    }
    CHECK(eva_native_edit(e, s->entry, "a\rb", 3) == -1 && eva_native_edit(e, s->entry, "a\nb", 3) == -1);
    CHECK(eva_native_edit(e, s->entry, NULL, 0) == -1 && eva_native_restore(e, NULL, 1) == -1);
    CHECK(eva_native_edit(e, s->entry, "x", 1024) == -1 && eva_native_restore(e, "x", UINT32_MAX) == -1);
    CHECK(eva_native_checkpoint(e, NULL, 1024) == -2);
    CHECK(eva_native_edit(e, s->reset, "x", 1) == 0 && eva_native_click(e, s->entry) == 0);
    CHECK(eva_native_edit(e, -1, "", 0) == 0 && eva_native_edit(e, INT32_MAX, "x", 1) == 0);
    CHECK(before == s->frames && heap == eva_native_heap(e) && !*eva_native_error(e));
}
int main(void) {
    Session a, b;
    char saved[1024], full[1024];
    const char *line = "水\r\n🐬";
    memset(full, 'x', 1019);
    memcpy(full+1019, "🐬", 5);
    CHECK(eva_native_edit(NULL, 0, "", 0) == -1 && eva_native_restore(NULL, "", 0) == -1);
    CHECK(eva_native_checkpoint(NULL, saved, sizeof saved) == -2);
    start(&a); start(&b);
    checkpoint(&a, "");
    CHECK(eva_native_edit(a.app, a.entry, "normalize", 9) == 1 && !strcmp(a.text, "NORMALIZED"));
    CHECK(eva_native_edit(a.app, a.entry, "ignore", 6) == 1 && !a.changes && !strcmp(a.text, "NORMALIZED"));
    invalid(&a);
    checkpoint(&a, "normalize");
    CHECK(eva_native_edit(a.app, a.note, "水🐬", 7) == 1 && a.changes == 1 && !strcmp(a.other, "水🐬"));
    CHECK(eva_native_edit(b.app, b.entry, "other", 5) == 1);
    mode(&a, "d");
    CHECK((a.flags & 8) && eva_native_edit(a.app, a.entry, "", 0) == 0);
    mode(&a, "h");
    CHECK((a.flags & 16) && eva_native_edit(a.app, a.entry, "", 0) == 0);
    checkpoint(&a, "normalize");
    for (const char *p = "mn"; *p; ++p) {
        mode(&a, p);
        unchanged(&a, 1024, -1);
        CHECK(eva_native_restore(a.app, "ignored", 7) == 0);
    }
    mode(&a, "o");
    CHECK(eva_native_edit(a.app, a.entry, full, 1023) == 1 && !strcmp(a.text, full));
    unchanged(&a, 0, -2);
    unchanged(&a, 1023, -2);
    checkpoint(&a, full);
    CHECK(eva_native_checkpoint(a.app, saved, sizeof saved) == 1023);
    for (const char *p = "bzl"; *p; ++p) {
        mode(&a, p);
        unchanged(&a, 1024, -2);
        CHECK(eva_native_restore(a.app, "blocked", 7) == -1);
        mode(&a, "o");
        checkpoint(&a, full);
    }
    eva_native_destroy(a.app);
    start(&a);
    CHECK(eva_native_restore(a.app, saved, 1023) == 1 && !strcmp(a.text, "restored"));
    checkpoint(&a, full);
    CHECK(eva_native_restore(a.app, line, (uint32_t)strlen(line)) == 1);
    checkpoint(&a, line);
    CHECK(eva_native_edit(a.app, a.entry, "", 0) == 1 && !*a.text);
    checkpoint(&a, "");
    uint32_t last = eva_native_heap(a.app), collections = 0;
    for (int i = 0; i < 80000; ++i) {
        const char *next = i % 51 == 0 ? full : (i & 1) ? "界🐬" : "a";
        CHECK(eva_native_edit(a.app, a.entry, next, (uint32_t)strlen(next)) == 1);
        CHECK(a.changes == 1 && !strcmp(a.text, next));
        uint32_t heap = eva_native_heap(a.app);
        if (heap < last) ++collections;
        last = heap;
        checkpoint(&a, next);
        if (!(i % 127)) {
            CHECK(eva_native_edit(b.app, b.note, next, (uint32_t)strlen(next)) == 1);
            CHECK(!strcmp(b.other, next));
            checkpoint(&b, "other");
        }
    }
    CHECK(!strcmp(b.text, "other"));
    if (collections < 2) fprintf(stderr, "Only %u collections, last heap size %u\n", collections, last);
    CHECK(collections >= 2);
    CHECK(eva_native_click(a.app, a.reset) == 1);
    checkpoint(&a, "");
    checkpoint(&b, "other");
    eva_native_destroy(a.app); eva_native_destroy(b.app);
    printf("Native edit passed: 80000 edits, %u collections, two instances and restart\n", collections);
    return 0;
}
