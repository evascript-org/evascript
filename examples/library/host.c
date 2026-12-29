/* Build with the two files emitted by eva build --library. */
#include "eva_library.h"
#include <stdio.h>
#include <string.h>

static int32_t label(void *user, uint32_t kind, const char *method, uint32_t k,
        const void *payload, uint32_t n, void *reply, uint32_t cap) {
    if (kind != EVA_LIBRARY_TEXT || k != 5 || memcmp(method, "label", k) || cap < 1 || n >= cap)
        return -1;
    ((char *)reply)[0] = *(const char *)user;
    memcpy((char *)reply + 1, payload, n);
    return (int32_t)n + 1;
}
int main(void) {
    char mark = '#';
    EvaLibraryHost host = {EVA_LIBRARY_ABI, sizeof host, &mark, label, NULL};
    EvaLibrary *app = eva_library_create(&host);
    EvaSlice result;
    if (!app) return 1;
    int rc = eva_library_call(app, EVA_LIBRARY_TEXT, "label", 5, "Eva", 3, &result);
    if (rc) fprintf(stderr, "%s\n", eva_library_error(app));
    else { fwrite(result.data, 1, result.bytes, stdout); putchar('\n'); }
    eva_library_destroy(app);
    return rc ? 1 : 0;
}
