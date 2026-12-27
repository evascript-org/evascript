/* Test receiver for the public C ABI. It reads only events, never expected
   frames. The independent runner compares each byte to the portable host. */
#include "eva_native.h"
#include <stdio.h>
#include <string.h>
#include <stdlib.h>

#define REQUIRE(x) do { if (!(x)) { fprintf(stderr,"Native UI assertion at line %d\n", __LINE__); exit(2); } } while (0)

typedef struct {
    EvaNative *app;
    FILE *out;
    int opened;
} Session;

static uint32_t read_word(FILE *in) {
    uint32_t n;
    REQUIRE(fread(&n, 4, 1, in) == 1);
    return n;
}
static void word(Session *s, uint32_t n) { REQUIRE(fwrite(&n, 4, 1, s->out) == 1); }
static void bytes(Session *s, const char *p, uint32_t n) {
    word(s, n);
    REQUIRE(p && fwrite(p, 1, n, s->out) == n);
}
static void text(Session *s, const char *p) {
    REQUIRE(p);
    bytes(s, p, (uint32_t)strlen(p));
}
static void opened(void *user, const char *title, int32_t w, int32_t h) {
    Session *s = (Session *)user;
    REQUIRE(++s->opened == 1);
    REQUIRE(eva_native_tick(s->app) < 0 && *eva_native_error(s->app));
    word(s, 1); text(s, title); word(s, w); word(s, h);
}
static void painted(void *user, const EvaPaint *c) {
    Session *s = (Session *)user;
    REQUIRE(c);
    word(s, 2);
    word(s, c->index); word(s, c->kind); word(s, c->x); word(s, c->y); word(s, c->w); word(s, c->h);
    text(s, c->id); text(s, c->text); text(s, c->fg); text(s, c->bg);
    word(s, c->size); word(s, c->radius); word(s, c->flags); text(s, c->action); word(s, c->inset);
}
static void framed(void *user, int32_t events, int32_t changes, int32_t delay, int32_t keep, const char *copy) {
    Session *s = (Session *)user;
    word(s, 3); word(s, events); word(s, changes); word(s, delay); word(s, keep); text(s, copy);
}
static void written(void *user, const char *p, uint32_t n) {
    Session *s = (Session *)user;
    word(s, 4); bytes(s, p, n);
}
static void init(Session *s, FILE *out) {
    EvaHost host = { EVA_NATIVE_ABI, s, opened, painted, framed, written };
    s->out = out;
    s->app = eva_native_create(&host);
    REQUIRE(s->app && !*eva_native_error(s->app) && !eva_native_heap(s->app));
    host.abi++;
    REQUIRE(!eva_native_create(&host));
    host.abi = EVA_NATIVE_ABI;
    host.frame = NULL;
    REQUIRE(!eva_native_create(&host));
    memset(&host, 0, sizeof host);
    REQUIRE(eva_native_tick(s->app) < 0 && *eva_native_error(s->app));
}
static void invalid_keys(EvaNative *app) {
    const char *bad[] = { "", "\xc1\x80", "\xe0\x80\x80", "\xed\xa0\x80", "\xf4\x90\x80\x80", "\xff", "\xf0\x9f" };
    uint32_t heap = eva_native_heap(app);
    REQUIRE(eva_native_start(app) < 0);
    REQUIRE(eva_native_key(app, NULL, 1, 0) < 0);
    REQUIRE(eva_native_key(app, "a", 1024, 0) < 0);
    REQUIRE(eva_native_key(app, "a", 1, 2) < 0);
    for (size_t i = 0; i < sizeof bad / sizeof bad[0]; ++i) {
        REQUIRE(eva_native_key(app, bad[i], (uint32_t)strlen(bad[i]), 0) < 0);
        REQUIRE(*eva_native_error(app));
    }
    REQUIRE(eva_native_heap(app) == heap);
    REQUIRE(eva_native_click(app, -1) == 0 && !*eva_native_error(app));
}
int main(void) {
    Session pair[2] = {0};
    FILE *in = fopen("input.bin", "rb");
    FILE *out = fopen("frames.bin", "wb");
    REQUIRE(in && out && !eva_native_create(NULL) && eva_native_start(NULL) < 0 && *eva_native_error(NULL));
    eva_native_destroy(NULL);
    init(&pair[0], out); init(&pair[1], out);
    uint32_t count = read_word(in);
    for (uint32_t i = 0; i < count; ++i) {
        uint32_t id = read_word(in), op = read_word(in), arg = read_word(in), n = read_word(in);
        char key[1023];
        REQUIRE(id < 2 && n <= sizeof key && fread(key, 1, n, in) == n);
        Session *s = &pair[id];
        EvaNative *app = s->app;
        int32_t status;
        if (op == 0) status = eva_native_start(app);
        else if (op == 1) status = eva_native_click(app, (int32_t)arg);
        else if (op == 2) status = eva_native_tick(app);
        else status = eva_native_key(app, key, n, (int32_t)arg);
        if (op == 4) {
            REQUIRE(status < 0 && *eva_native_error(app));
            REQUIRE(eva_native_tick(app) < 0 && *eva_native_error(app));
            printf("Contained failure: %s\n", eva_native_error(app));
        } else {
            if (status < 0) fprintf(stderr, "Unexpected failure: %s\n", eva_native_error(app));
            REQUIRE(status >= 0 && !*eva_native_error(app));
            if (op == 0) invalid_keys(app);
        }
        word(s, 5); word(s, id); word(s, status); word(s, eva_native_heap(app));
    }
    REQUIRE(feof(in) || fgetc(in) == EOF);
    REQUIRE(pair[0].opened == 1 && pair[1].opened == 1);
    REQUIRE(!fclose(in) && !fclose(out));
    eva_native_destroy(pair[0].app); eva_native_destroy(pair[1].app);
    return 0;
}
