package ru.mxdxck.gcodecnc;

/** Нативная часть (libfresa_llm.so: llama.cpp + mtmd). Есть только в тестовой сборке «Fresa ТЕСТ ИИ». */
final class AiNative {
    interface Listener { boolean onToken(String piece); }   // true — остановить
    static boolean loaded;
    static String loadError = "";
    static {
        try { System.loadLibrary("fresa_llm"); loaded = true; }
        catch (Throwable t) { loaded = false; loadError = String.valueOf(t.getMessage()); }
    }
    static native long load(String model, String mmproj, int nCtx, int nThreads, String[] err);
    static native String run(long h, byte[] image, String prompt, int maxTokens, Listener l, String[] err);
    static native void stop(long h);
    static native void free(long h);
    private AiNative() { }
}
