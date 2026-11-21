package ru.mxdxck.gcodecnc;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.Context;
import android.os.Build;
import android.os.StatFs;
import android.util.Base64;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.io.RandomAccessFile;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Мост «FresaAI» для страницы (только тестовая сборка). Модель НЕ входит в APK и НЕ скачивается сама:
 * загрузка — только по кнопке, с подтверждением размера; проверка SHA-256; докачка; отмена; удаление.
 * Перед загрузкой в память — проверка свободной ОЗУ; при нехватке памяти система вызывает onTrimMemory → выгрузка.
 * Облака нет: адрес файлов — открытое хранилище моделей, данные чертежей никуда не отправляются.
 */
public final class AiBridge {
    // Qwen3-VL-2B-Instruct (Apache-2.0), квант Q4_K_M + проектор Q8_0 — по замеру ~3,1 ГБ памяти при контексте 4096
    static final String[][] FILES = {
        { "model", "Qwen3VL-2B-Instruct-Q4_K_M.gguf", "https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF/resolve/main/Qwen3VL-2B-Instruct-Q4_K_M.gguf", BuildAi.MODEL_SHA256, BuildAi.MODEL_BYTES },
        { "mmproj", "mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf", "https://huggingface.co/Qwen/Qwen3-VL-2B-Instruct-GGUF/resolve/main/mmproj-Qwen3VL-2B-Instruct-Q8_0.gguf", BuildAi.MMPROJ_SHA256, BuildAi.MMPROJ_BYTES },
    };
    static final long NEED_RAM = 3_400L << 20;     // свободной памяти перед загрузкой (замер 3,1 ГБ + запас)

    private final Activity act;
    private final WebView web;
    private final File dir;
    private final ExecutorService io = Executors.newSingleThreadExecutor(), cpu = Executors.newSingleThreadExecutor();
    private final AtomicBoolean cancelDl = new AtomicBoolean(false);
    private volatile String dlState = "idle";      // idle | downloading | verifying | done | error | cancelled
    private volatile long dlDone, dlTotal;
    private volatile String dlError = "";
    private volatile long handle = 0;
    private volatile boolean busy = false;

    public AiBridge(Activity act, WebView web) {
        this.act = act; this.web = web;
        dir = new File(act.getFilesDir(), "models"); dir.mkdirs();
    }

    private void emit(JSONObject o) { final String js = "window.__fresaAI&&window.__fresaAI.onEvent(" + o + ")"; act.runOnUiThread(() -> web.evaluateJavascript(js, null)); }
    private static JSONObject j(Object... kv) { JSONObject o = new JSONObject(); try { for (int i = 0; i + 1 < kv.length; i += 2) o.put((String) kv[i], kv[i + 1]); } catch (Exception ignored) { } return o; }
    private File file(int i) { return new File(dir, FILES[i][1]); }
    private boolean ready() { for (int i = 0; i < FILES.length; i++) if (!file(i).isFile() || file(i).length() != Long.parseLong(FILES[i][4])) return false; return new File(dir, "verified").isFile(); }
    private long totalBytes() { long t = 0; for (String[] f : FILES) t += Long.parseLong(f[4]); return t; }

    @JavascriptInterface
    public String status() {
        ActivityManager am = (ActivityManager) act.getSystemService(Context.ACTIVITY_SERVICE);
        ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo(); am.getMemoryInfo(mi);
        long free = new StatFs(dir.getAbsolutePath()).getAvailableBytes();
        boolean ok = AiNative.loaded && ready();
        String reason = !AiNative.loaded ? "в этой сборке нет нативной части llama.cpp (" + AiNative.loadError + ")"
            : !ready() ? "модель не скачана: Qwen3-VL-2B, " + (totalBytes() >> 20) + " МБ. Скачать можно только кнопкой «Скачать модель»"
            : mi.totalMem < NEED_RAM + (1L << 30) ? "модель скачана, но памяти телефона мало (" + (mi.totalMem >> 20) + " МБ) — запуск может закрыть приложение"
            : "модель на телефоне, готова (" + (handle != 0 ? "в памяти" : "загрузится при запуске") + ")";
        return j("ok", ok, "reason", reason, "native", AiNative.loaded, "modelReady", ready(), "loaded", handle != 0, "busy", busy,
            "download", dlState, "done", dlDone, "total", dlTotal > 0 ? dlTotal : totalBytes(), "error", dlError,
            "ramTotal", mi.totalMem, "ramAvail", mi.availMem, "lowMemory", mi.lowMemory, "freeDisk", free,
            "abi", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "?", "bytes", totalBytes()).toString();
    }

    /** Скачать модель (только по явной кнопке). Докачка по Range, проверка SHA-256, проверка свободного места. */
    @JavascriptInterface
    public String download() {
        if ("downloading".equals(dlState) || "verifying".equals(dlState)) return status();
        long need = 0; for (int i = 0; i < FILES.length; i++) need += Math.max(0, Long.parseLong(FILES[i][4]) - (file(i).isFile() ? file(i).length() : 0));
        long free = new StatFs(dir.getAbsolutePath()).getAvailableBytes();
        if (free < need + (200L << 20)) { dlState = "error"; dlError = "мало места: нужно " + (need >> 20) + " МБ + 200 МБ запаса, свободно " + (free >> 20) + " МБ"; emit(j("type", "download", "state", dlState, "error", dlError)); return status(); }
        cancelDl.set(false); dlState = "downloading"; dlError = ""; dlTotal = totalBytes();
        io.execute(() -> {
            try {
                long base = 0;
                for (int i = 0; i < FILES.length; i++) {
                    File f = file(i); long size = Long.parseLong(FILES[i][4]);
                    if (!(f.isFile() && f.length() == size)) fetch(FILES[i][2], f, size, base);
                    base += size;
                }
                dlState = "verifying"; emit(j("type", "download", "state", dlState));
                for (int i = 0; i < FILES.length; i++) {
                    String got = sha256(file(i));
                    if (!got.equalsIgnoreCase(FILES[i][3])) { file(i).delete(); throw new Exception("контрольная сумма " + FILES[i][1] + " не совпала — файл удалён, скачай заново"); }
                }
                new File(dir, "verified").createNewFile();
                dlState = "done"; emit(j("type", "download", "state", dlState));
            } catch (Exception e) {
                dlState = cancelDl.get() ? "cancelled" : "error"; dlError = String.valueOf(e.getMessage());
                emit(j("type", "download", "state", dlState, "error", dlError));
            }
        });
        return status();
    }

    private void fetch(String url, File f, long size, long base) throws Exception {
        long have = f.isFile() ? f.length() : 0;
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        c.setInstanceFollowRedirects(true); c.setConnectTimeout(15000); c.setReadTimeout(30000);
        if (have > 0) c.setRequestProperty("Range", "bytes=" + have + "-");
        int code = c.getResponseCode();
        if (code == 200 && have > 0) have = 0;                       // сервер не умеет докачку — с начала
        else if (code != 200 && code != 206) throw new Exception("сервер ответил " + code);
        try (InputStream in = c.getInputStream(); RandomAccessFile out = new RandomAccessFile(f, "rw")) {
            out.setLength(have); out.seek(have);
            byte[] b = new byte[1 << 16]; int n; long last = 0;
            while ((n = in.read(b)) > 0) {
                if (cancelDl.get()) throw new Exception("загрузка отменена (скачанное сохранено — продолжится с этого места)");
                out.write(b, 0, n); have += n; dlDone = base + have;
                long now = System.currentTimeMillis(); if (now - last > 500) { last = now; emit(j("type", "download", "state", "downloading", "done", dlDone, "total", dlTotal)); }
            }
        } finally { c.disconnect(); }
        if (have != size) throw new Exception("файл скачан не полностью (" + (have >> 20) + " из " + (size >> 20) + " МБ) — нажми «Скачать» ещё раз, продолжится");
    }

    private static String sha256(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) { byte[] b = new byte[1 << 16]; int n; while ((n = in.read(b)) > 0) md.update(b, 0, n); }
        StringBuilder s = new StringBuilder(); for (byte x : md.digest()) s.append(String.format("%02x", x)); return s.toString();
    }

    @JavascriptInterface public void cancelDownload() { cancelDl.set(true); }

    @JavascriptInterface
    public String deleteModel() {
        unload(); for (int i = 0; i < FILES.length; i++) file(i).delete(); new File(dir, "verified").delete();
        dlState = "idle"; dlDone = 0; return status();
    }

    /** Запуск: картинка (base64 PNG/JPEG) + вопрос. Ответ — событием {type:'result', job, text, ms} или {type:'error'}. */
    @JavascriptInterface
    public String run(final String imageB64, final String prompt, final int nCtx, final int maxTokens, final String job) {
        if (busy) return j("ok", false, "error", "модель уже работает").toString();
        if (!AiNative.loaded || !ready()) return j("ok", false, "error", "модель не скачана").toString();
        busy = true;
        cpu.execute(() -> {
            long t0 = System.currentTimeMillis();
            try {
                if (handle == 0) {
                    ActivityManager am = (ActivityManager) act.getSystemService(Context.ACTIVITY_SERVICE);
                    ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo(); am.getMemoryInfo(mi);
                    if (mi.availMem < NEED_RAM) throw new Exception("мало свободной памяти: " + (mi.availMem >> 20) + " МБ, нужно ~" + (NEED_RAM >> 20) + " МБ. Закрой другие приложения");
                    String[] err = new String[1];
                    int threads = Math.max(2, Math.min(4, Runtime.getRuntime().availableProcessors() - 2));
                    handle = AiNative.load(file(0).getAbsolutePath(), file(1).getAbsolutePath(), nCtx > 0 ? nCtx : 4096, threads, err);
                    if (handle == 0) throw new Exception("модель не загрузилась: " + err[0]);
                    emit(j("type", "loaded", "job", job, "ms", System.currentTimeMillis() - t0));
                }
                String[] err = new String[1];
                byte[] img = Base64.decode(imageB64, Base64.DEFAULT);
                String out = AiNative.run(handle, img, prompt, maxTokens > 0 ? maxTokens : 1500, null, err);
                if (out == null) throw new Exception(err[0] != null ? err[0] : "нет ответа");
                emit(j("type", "result", "job", job, "text", out, "ms", System.currentTimeMillis() - t0));
            } catch (Throwable e) {
                emit(j("type", "error", "job", job, "error", String.valueOf(e.getMessage())));
            } finally { busy = false; }
        });
        return j("ok", true, "job", job).toString();
    }

    @JavascriptInterface public void stop() { long h = handle; if (h != 0) AiNative.stop(h); }

    /** Выгрузить модель из памяти (после работы, при нехватке памяти, при удалении). */
    @JavascriptInterface
    public void unload() {
        final long h = handle; handle = 0;
        if (h != 0) { AiNative.stop(h); cpu.execute(() -> AiNative.free(h)); }
    }

    /** Из MainActivity.onTrimMemory: система просит память — модель выгружается. */
    public void onTrimMemory(int level) { if (level >= 15 /* TRIM_MEMORY_RUNNING_CRITICAL и выше */ && !busy) unload(); }
}
