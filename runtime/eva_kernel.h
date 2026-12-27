/* EvaScript kernel ABI 1. C99 / C++ with no platform or UI dependencies. */
#ifndef EVA_KERNEL_H
#define EVA_KERNEL_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

#define EVA_KERNEL_ABI 1
#define EVA_KERNEL_MEMORY_BYTES 134217728u
#define EVA_KERNEL_MAX_ARGS 32u

typedef struct EvaKernel EvaKernel;
typedef struct EvaKernelSignature {
    const char *module;  /* Empty for an exported function. */
    const char *name;
    uint32_t arity;
} EvaKernelSignature;

/* The callback gets the exact declared import and borrowed arguments.
   Return 0 after writing a signed 32-bit result. Other returns trap this
   instance. Only memory and error access are allowed inside the callback. */
typedef int32_t (*EvaKernelInvoke)(void *user, EvaKernel *app,
    const char *module, const char *name, const int32_t *argv,
    uint32_t argc, int32_t *result);
typedef struct EvaKernelImport {
    const char *module;
    const char *name;
    uint32_t arity;
    EvaKernelInvoke invoke;
} EvaKernelImport;
typedef struct EvaKernelHost {
    uint32_t abi;
    void *user;
    const EvaKernelImport *imports;
    uint32_t import_count;
} EvaKernelHost;

/* Static, immutable descriptors. Out-of-range indexes return NULL. */
uint32_t eva_kernel_import_count(void);
uint32_t eva_kernel_export_count(void);
const EvaKernelSignature *eva_kernel_import(uint32_t index);
const EvaKernelSignature *eva_kernel_export(uint32_t index);

/* Supply every declared import exactly once, in any order. No extra
   capabilities. Callbacks and user are copied. Creation never runs main.
   A NULL host is allowed only if the program declares no imports. */
EvaKernel *eva_kernel_create(const EvaKernelHost *host);
void eva_kernel_destroy(EvaKernel *app);
/* Named exports are all declared functions, never externs. UTF-8 names.
   0 means success. On error the result stays unchanged and status is
   negative. A runtime trap requires a new instance. Bad arguments and
   attempted reentry are rejected without executing the requested call. */
int32_t eva_kernel_call(EvaKernel *app, const char *name, const int32_t *argv,
                        uint32_t argc, int32_t *result);
/* Logical 128 MiB address space, little endian. Check for NULL. The bytes
   are mutable and belong to this instance until destroy. Invalid ranges
   never extend or wrap the address space. Serialize all access per app. */
uint8_t *eva_kernel_memory(EvaKernel *app, uint32_t offset, uint32_t length);
const char *eva_kernel_error(EvaKernel *app);

#ifdef __cplusplus
}
#endif
#endif
