/* One instance per Activity. All entry points run on the creating thread.
 * The ABI only lends strings during callbacks. Own the bytes before returning.
 * EN01 is a private little-endian JNI packet, not a second Eva runtime. */
#include "eva_native.h"
#include <jni.h>
#include <stdint.h>
#include <stdlib.h>
#include <string.h>

#if EVA_NATIVE_ABI != 1
#error "Expected Eva native ABI 1"
#endif

enum { OPEN = 1, PAINT = 2, FRAME = 3, WRITE = 4, MAX_PACKET = 32 * 1024 * 1024 };
typedef struct {
    EvaNative *app;
    uint8_t *bytes;
    uint32_t length, capacity;
    int failed, busy;
} Bridge;

static void error(JNIEnv *env, const char *message) {
    jclass ex = (*env)->FindClass(env, "java/lang/IllegalStateException");
    if (ex != NULL) {
        (*env)->ThrowNew(env, ex, message);
        (*env)->DeleteLocalRef(env, ex);
    }
}

static int reserve(Bridge *b, uint32_t count) {
    if (b->failed || count > MAX_PACKET - b->length) { b->failed = 1; return 0; }
    if (b->capacity >= b->length + count) return 1;
    uint32_t n = b->capacity ? b->capacity : 2048;
    while (n < b->length + count) n *= 2;
    uint8_t *p = (uint8_t *)realloc(b->bytes, n);
    if (!p) { b->failed = 1; return 0; }
    b->bytes = p; b->capacity = n;
    return 1;
}

static void put32(uint8_t *p, uint32_t v) {
    p[0]=(uint8_t)v; p[1]=(uint8_t)(v>>8);
    p[2]=(uint8_t)(v>>16); p[3]=(uint8_t)(v>>24);
}
static void number(Bridge *b, int32_t v) {
    if (reserve(b, 4)) { put32(b->bytes+b->length, (uint32_t)v); b->length += 4; }
}
static void block(Bridge *b, const char *s, uint32_t n) {
    if (n > MAX_PACKET || (n && !s)) { b->failed = 1; return; }
    number(b, (int32_t)n);
    if (n && reserve(b, n)) { memcpy(b->bytes+b->length,s,n); b->length += n; }
}
static void string(Bridge *b, const char *s) {
    size_t n = s ? strlen(s) : 0;
    if (n > MAX_PACKET) { b->failed=1; return; }
    block(b, s, (uint32_t)n);
}
static void opened(void *state,const char *s,int32_t width,int32_t height) {
    Bridge *b=(Bridge *)state;
    number(b,OPEN); string(b,s); number(b,width); number(b,height);
}
static void painted(void *state,const EvaPaint *p) {
    Bridge *b=(Bridge *)state;
    if (!p) { b->failed=1; return; }
    number(b,PAINT); number(b,p->index); number(b,p->kind);
    number(b,p->x); number(b,p->y); number(b,p->w); number(b,p->h);
    string(b,p->id); string(b,p->text); string(b,p->fg); string(b,p->bg);
    number(b,p->size); number(b,p->radius); number(b,p->flags);
    string(b,p->action); number(b,p->inset);
}
static void framed(void *state, int32_t events,int32_t changes,
                   int32_t delay,int32_t keep,const char *copy) {
    Bridge *b=(Bridge *)state;
    number(b,FRAME); number(b,events); number(b,changes);
    number(b,delay); number(b,keep); string(b,copy);
}
static void wrote(void *state, const char *bytes, uint32_t size) {
    Bridge *b=(Bridge *)state; number(b,WRITE); block(b,bytes,size);
}

JNIEXPORT jint JNICALL Java_org_evascript_nativeui_Engine_machine(JNIEnv *env,jclass type) {
    (void)env; (void)type;
#if defined(__ANDROID__) && defined(__aarch64__)
    return 183; /* EM_AARCH64 */
#elif defined(__ANDROID__) && defined(__x86_64__)
    return 62;  /* EM_X86_64 */
#elif defined(_WIN64)
    return 0x8664; /* Windows-only host test */
#else
#error "Unsupported target"
#endif
}

JNIEXPORT jlong JNICALL Java_org_evascript_nativeui_Engine_create(
        JNIEnv *env,jclass type) {
    (void)type;
    Bridge *b=(Bridge *)calloc(1,sizeof(Bridge));
    if (!b) { error(env,"Cannot allocate Eva host"); return 0; }
    const EvaHost callbacks={ EVA_NATIVE_ABI,b,opened,painted,framed,wrote };
    b->app=eva_native_create(&callbacks);
    if (!b->app || b->failed) {
        eva_native_destroy(b->app); free(b->bytes); free(b);
        error(env,"Could not create Eva native instance"); return 0;
    }
    return (jlong)(intptr_t)b;
}

JNIEXPORT jbyteArray JNICALL Java_org_evascript_nativeui_Engine_dispatch(
        JNIEnv *env,jclass type,jlong handle,jint op,jint argument,jbyteArray key) {
    (void)type;
    Bridge *b=(Bridge *)(intptr_t)handle;
    if (!b || b->busy) { error(env,"Closed or busy Eva native instance"); return NULL; }
    char data[1024];
    jsize size=0;
    if (op==3 || op==4 || op==5) {
        size=key ? (*env)->GetArrayLength(env,key) : 0;
        if (!key || size>1023 || (op==3 && (!size || (argument!=0 && argument!=1)))) {
            error(env,"Invalid native text length or key repeat"); return NULL;
        }
        if (size) (*env)->GetByteArrayRegion(env,key,0,size,(jbyte *)data);
        if ((*env)->ExceptionCheck(env)) return NULL;
        data[size]=0;
    }
    b->length=0; b->failed=0; b->busy=1;
    number(b,0x31304e45); number(b,0); number(b,0);
    int32_t status;
    switch (op) {
        case 0: status=eva_native_start(b->app); break;
        case 1: status=eva_native_click(b->app,argument); break;
        case 2: status=eva_native_tick(b->app); break;
        case 3: status=eva_native_key(b->app,data,(uint32_t)size,argument); break;
#ifdef EVA_ANDROID_ABI33
        case 4: case 5: status=0; break;
#else
        case 4: status=eva_native_edit(b->app,argument,data,(uint32_t)size); break;
        case 5: status=eva_native_restore(b->app,data,(uint32_t)size); break;
#endif
        default: b->busy=0; error(env,"Unknown Eva operation"); return NULL;
    }
    number(b,0); string(b,eva_native_error(b->app));
    b->busy=0;
    if (b->failed) { error(env,"Eva frame exceeds the host packet budget"); return NULL; }
    put32(b->bytes+4,(uint32_t)status);
    put32(b->bytes+8,eva_native_heap(b->app));
    jbyteArray out=(*env)->NewByteArray(env,(jsize)b->length);
    if (out) (*env)->SetByteArrayRegion(env,out,0,(jsize)b->length,(const jbyte *)b->bytes);
    return out;
}

/* Pull after dispatch has finished. The frame's copy string is unrelated.
 * Use ordinary UTF-8 bytes even for supplementary characters and empty text. */
JNIEXPORT jint JNICALL Java_org_evascript_nativeui_Engine_snapshot(
        JNIEnv *env,jclass type,jlong handle,jbyteArray dst) {
    (void)type;
    Bridge *b=(Bridge *)(intptr_t)handle;
    if (!b || b->busy || !dst || (*env)->GetArrayLength(env,dst)!=1024) return -2;
#ifdef EVA_ANDROID_ABI33
    return -1;
#else
    char data[1024];
    memset(data,0xff,sizeof(data));
    b->busy=1;
    int32_t n=eva_native_checkpoint(b->app,data,sizeof(data));
    b->busy=0;
    if (n==-1) return -1;
    if (n<0 || n>=1024 || data[n]!=0 || memchr(data,0,(size_t)n)) return -2;
    (*env)->SetByteArrayRegion(env,dst,0,n+1,(const jbyte *)data);
    return n;
#endif
}

JNIEXPORT void JNICALL Java_org_evascript_nativeui_Engine_dispose(
        JNIEnv *env,jclass type,jlong handle) {
    (void)type;
    Bridge *b=(Bridge *)(intptr_t)handle;
    if (!b) return;
    if (b->busy) { error(env,"Cannot destroy an active Eva host"); return; }
    eva_native_destroy(b->app);
    free(b->bytes); free(b);
}
