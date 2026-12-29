/* EvaScript library ABI 1. Public C99 interface, also usable from C++. */
#ifndef EVA_LIBRARY_H
#define EVA_LIBRARY_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif
#define EVA_LIBRARY_ABI 1u
#define EVA_LIBRARY_MAX_BYTES 1048576u
#define EVA_LIBRARY_MAX_METHOD 255u
#define EVA_LIBRARY_TEXT 0u
#define EVA_LIBRARY_BYTES 1u
#define EVA_LIBRARY_BAD_INPUT (-1)
#define EVA_LIBRARY_BAD_RESULT (-2)
#define EVA_LIBRARY_FAILED (-3)
#define EVA_LIBRARY_BUSY (-4)
#ifndef EVA_LIBRARY_API
#define EVA_LIBRARY_API
#endif

typedef struct EvaLibrary EvaLibrary;
typedef struct EvaSlice {
    const void *data;
    uint32_t bytes;
} EvaSlice;

/* Borrowed slices. Copy data before returning. Return the byte length
   written to reply or -1 to decline. Any other invalid reply traps. */
typedef int32_t (*EvaInvoke)(void *user, uint32_t kind, const char *method,
    uint32_t method_bytes, const void *payload, uint32_t payload_bytes,
    void *reply, uint32_t capacity);
typedef void (*EvaWrite)(void *user, const char *data, uint32_t bytes);
typedef struct EvaLibraryHost {
    uint32_t abi, size;
    void *user;
    EvaInvoke invoke;
    EvaWrite write;
} EvaLibraryHost;

EVA_LIBRARY_API uint32_t eva_library_abi(void);
/* NULL host selects no callbacks. One thread at a time per instance. */
EVA_LIBRARY_API EvaLibrary *eva_library_create(const EvaLibraryHost *host);
/* UTF-8 method, no NUL. The payload and reply use the same kind.
   On success, returns 0 and lends out->data until the next call or
   destruction. On error, out is untouched. A trap poisons this instance. */
EVA_LIBRARY_API int32_t eva_library_call(EvaLibrary *app, uint32_t kind,
    const char *method, uint32_t method_bytes,
    const void *payload, uint32_t payload_bytes, EvaSlice *out);
EVA_LIBRARY_API const char *eva_library_error(const EvaLibrary *app);
EVA_LIBRARY_API void eva_library_destroy(EvaLibrary *app);

#ifdef __cplusplus
}
#endif
#endif
