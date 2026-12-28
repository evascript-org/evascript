/* EvaScript 3.4 portable native UI ABI 1. C99 / C++. No platform headers. */
#ifndef EVA_NATIVE_H
#define EVA_NATIVE_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
#define EVA_NATIVE_ABI 1
typedef struct EvaNative EvaNative;
typedef struct EvaPaint {
    /* kind 4: id is the input ID, text is its bound value, action is the hint.
       Flag bits 8 and 16 disable and hide a control, respectively. */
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
/* Supply a non-null UTF-8 buffer of 0..1023 bytes, without a NUL byte.
   Replace the entire input (no CR/LF), or restore after the initial render.
   Events return 1 if handled, 0 if ignored, -1 on error. Invalid input
   does not dispatch an event. A missing or nil :checkpoint opts out. */
int32_t eva_native_edit(EvaNative *app, int32_t index, const char *utf8, uint32_t bytes);
int32_t eva_native_restore(EvaNative *app, const char *utf8, uint32_t bytes);
/* After an event returns, pass a 1024-byte buffer. Success writes the
   current UTF-8 checkpoint and a NUL, returning the byte count without
   the NUL. Zero requests clearing storage. -1 (opted out) and -2 (invalid
   state, content or capacity) leave the destination and storage untouched. */
int32_t eva_native_checkpoint(EvaNative *app, char *dst, uint32_t capacity);
uint32_t eva_native_heap(EvaNative *app);
const char *eva_native_error(EvaNative *app);
void eva_native_destroy(EvaNative *app);
#ifdef __cplusplus
}
#endif
#endif
