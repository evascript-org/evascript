/* Only in the instrumentation package. No host I/O or callbacks. */
#include <jni.h>
#include "eva_library.h"

JNIEXPORT jbyteArray JNICALL Java_org_evascript_nativeui_UpgradeProbe_solve(
        JNIEnv *env, jclass cls, jint machine) {
    (void)cls;
#if defined(__aarch64__)
    if (machine != 183) return NULL;
#elif defined(__x86_64__)
    if (machine != 62) return NULL;
#else
#error Unsupported Android target
#endif
    if (eva_library_abi() != EVA_LIBRARY_ABI) return NULL;
    EvaLibrary *vm = eva_library_create(NULL);
    if (!vm) return NULL;
    EvaSlice out = {0};
    jbyteArray result = NULL;
    if (!eva_library_call(vm, EVA_LIBRARY_TEXT, "verify", 6, "", 0, &out) &&
            out.data && out.bytes && out.bytes <= EVA_LIBRARY_MAX_BYTES) {
        result = (*env)->NewByteArray(env, (jsize)out.bytes);
        if (result) (*env)->SetByteArrayRegion(env, result, 0, (jsize)out.bytes, (const jbyte *)out.data);
    }
    eva_library_destroy(vm);
    return result;
}
