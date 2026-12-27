/* EvaScript 3.3 portable native UI ABI 1. C99 / C++. No platform headers. */
#ifndef EVA_NATIVE_H
#define EVA_NATIVE_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
#define EVA_NATIVE_ABI 1
typedef struct EvaNative EvaNative;
typedef struct EvaPaint {
    int32_t index, kind, x, y, w, h;
    const char *id, *text, *fg, *bg;
    int32_t size, radius, flags;
    const char *action;
    int32_t inset;
} EvaPaint;
typedef struct EvaHost {
    uint32_t abi;
    void *user;
    void (*open)(void *user, const char *title, int32_t width, int32_t height);
    void (*paint)(void *user, const EvaPaint *cmd);
    void (*frame)(void *user, int32_t events, int32_t changes, int32_t delay_ms, int32_t keep, const char *copy);
    void (*write)(void *user, const char *data, uint32_t length);
} EvaHost;
/* Copy host on creation. Render only on start, dispatch and tick.
   Each instance has private state. Call from one thread at a time, no reentry.
   Callback strings are valid UTF-8 and temporary. Copy during callback. */
EvaNative *eva_native_create(const EvaHost *host);
int32_t eva_native_start(EvaNative *app);
int32_t eva_native_click(EvaNative *app, int32_t index);
int32_t eva_native_tick(EvaNative *app);
int32_t eva_native_key(EvaNative *app, const char *utf8, uint32_t bytes, int32_t repeat);
uint32_t eva_native_heap(EvaNative *app);
const char *eva_native_error(EvaNative *app);
void eva_native_destroy(EvaNative *app);
#ifdef __cplusplus
}
#endif
#endif
