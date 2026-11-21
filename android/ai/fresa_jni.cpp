// JNI: ru.mxdxck.gcodecnc.AiNative (только тестовая сборка «Fresa ТЕСТ»). Вызовы — из фонового потока Java.
#include <jni.h>
#include <string>
#include "fresa_core.h"

static std::string str(JNIEnv * e, jstring s) { if (!s) return ""; const char * c = e->GetStringUTFChars(s, nullptr); std::string r(c); e->ReleaseStringUTFChars(s, c); return r; }

extern "C" JNIEXPORT jlong JNICALL Java_ru_mxdxck_gcodecnc_AiNative_load(JNIEnv * e, jclass, jstring model, jstring mmproj, jint nCtx, jint nThreads, jobjectArray errOut) {
    char err[512] = {0};
    fresa_llm * h = fresa_load(str(e, model).c_str(), str(e, mmproj).c_str(), nCtx, nThreads, err, sizeof err);
    if (!h && errOut && e->GetArrayLength(errOut) > 0) e->SetObjectArrayElement(errOut, 0, e->NewStringUTF(err));
    return (jlong) h;
}

struct Cb { JNIEnv * e; jobject listener; jmethodID m; };
static int onTok(const char * piece, void * u) {
    Cb * cb = (Cb *) u; if (!cb->listener) return 0;
    jstring p = cb->e->NewStringUTF(piece); jboolean stop = cb->e->CallBooleanMethod(cb->listener, cb->m, p); cb->e->DeleteLocalRef(p);
    return stop ? 1 : 0;
}

extern "C" JNIEXPORT jstring JNICALL Java_ru_mxdxck_gcodecnc_AiNative_run(JNIEnv * e, jclass, jlong h, jbyteArray image, jstring prompt, jint maxTokens, jobject listener, jobjectArray errOut) {
    jsize n = e->GetArrayLength(image); jbyte * b = e->GetByteArrayElements(image, nullptr);
    Cb cb{ e, listener, nullptr };
    if (listener) { jclass c = e->GetObjectClass(listener); cb.m = e->GetMethodID(c, "onToken", "(Ljava/lang/String;)Z"); }
    char err[512] = {0};
    char * r = fresa_run((fresa_llm *) h, (const unsigned char *) b, (size_t) n, str(e, prompt).c_str(), maxTokens, listener ? onTok : nullptr, &cb, err, sizeof err);
    e->ReleaseByteArrayElements(image, b, JNI_ABORT);
    if (!r) { if (errOut && e->GetArrayLength(errOut) > 0) e->SetObjectArrayElement(errOut, 0, e->NewStringUTF(err)); return nullptr; }
    jstring s = e->NewStringUTF(r); fresa_free_str(r); return s;
}

extern "C" JNIEXPORT void JNICALL Java_ru_mxdxck_gcodecnc_AiNative_stop(JNIEnv *, jclass, jlong h) { fresa_stop((fresa_llm *) h); }
extern "C" JNIEXPORT void JNICALL Java_ru_mxdxck_gcodecnc_AiNative_free(JNIEnv *, jclass, jlong h) { fresa_free((fresa_llm *) h); }
