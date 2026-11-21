#include "fresa_core.h"
#include "llama.h"
#include "mtmd.h"
#include "mtmd-helper.h"
#include <atomic>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

struct fresa_llm {
    llama_model * model = nullptr;
    llama_context * lctx = nullptr;
    mtmd_context * mctx = nullptr;
    std::atomic<bool> stop{false};
    int n_batch = 512;
};

static void set_err(char * err, size_t n, const std::string & s) { if (err && n) { std::snprintf(err, n, "%s", s.c_str()); } }

extern "C" fresa_llm * fresa_load(const char * model_path, const char * mmproj_path, int n_ctx, int n_threads, char * err, size_t err_len) {
    static bool inited = false; if (!inited) { llama_backend_init(); inited = true; }
    auto * h = new fresa_llm();
    llama_model_params mp = llama_model_default_params();
    mp.n_gpu_layers = 0;                                   // только CPU: одинаково на всех телефонах
    h->model = llama_model_load_from_file(model_path, mp);
    if (!h->model) { set_err(err, err_len, "модель не загрузилась"); delete h; return nullptr; }
    llama_context_params cp = llama_context_default_params();
    cp.n_ctx = n_ctx > 0 ? n_ctx : 4096; cp.n_batch = h->n_batch; cp.n_threads = n_threads; cp.n_threads_batch = n_threads;
    h->lctx = llama_init_from_model(h->model, cp);
    if (!h->lctx) { set_err(err, err_len, "не хватило памяти на контекст"); llama_model_free(h->model); delete h; return nullptr; }
    mtmd_context_params mpp = mtmd_context_params_default();
    mpp.use_gpu = false; mpp.n_threads = n_threads; mpp.print_timings = false;
    h->mctx = mtmd_init_from_file(mmproj_path, h->model, mpp);
    if (!h->mctx) { set_err(err, err_len, "проектор картинок (mmproj) не загрузился"); llama_free(h->lctx); llama_model_free(h->model); delete h; return nullptr; }
    return h;
}

extern "C" char * fresa_run(fresa_llm * h, const unsigned char * img, size_t img_len, const char * prompt, int max_tokens,
                            int (*on_token)(const char *, void *), void * user, char * err, size_t err_len) {
    if (!h) { set_err(err, err_len, "модель не загружена"); return nullptr; }
    h->stop = false;
    llama_memory_clear(llama_get_memory(h->lctx), true);   // новый запрос — с чистого контекста
    // llama.cpp b12420: помощник возвращает обёртку (картинка или видео); у картинки video_ctx пустой
    mtmd_helper_bitmap_wrapper bw = mtmd_helper_bitmap_init_from_buf(h->mctx, img, img_len, false, mtmd_helper_init_opt_default());
    mtmd_bitmap * bmp = bw.bitmap;
    if (bw.video_ctx) mtmd_helper_video_free(bw.video_ctx);
    if (!bmp) { set_err(err, err_len, "картинка не раскодировалась"); return nullptr; }
    // шаблон чата модели: сообщение пользователя = метка картинки + вопрос
    std::string content = std::string(mtmd_default_marker()) + "\n" + prompt;
    llama_chat_message msg{ "user", content.c_str() };
    // Qwen3-VL — формат ChatML. Встроенный в модель шаблон (Jinja) старая функция llama_chat_apply_template не понимает:
    // без шаблона модель сразу заканчивала ответ (пустой ответ — найдено проверкой на ПК, 21.11)
    const char * tmpl = "chatml";
    std::vector<char> buf(content.size() + 1024);
    int n = llama_chat_apply_template(tmpl, &msg, 1, true, buf.data(), (int) buf.size());
    if (n > (int) buf.size()) { buf.resize(n + 1); n = llama_chat_apply_template(tmpl, &msg, 1, true, buf.data(), (int) buf.size()); }
    std::string formatted = n > 0 ? std::string(buf.data(), n) : content;
    // b12420: у текста есть длина (text_len) — без неё в запрос попадал мусор из памяти (найдено проверкой на ПК, 21.11)
    mtmd_input_text txt{}; txt.text = formatted.c_str(); txt.text_len = formatted.size(); txt.add_special = true; txt.parse_special = true;
    mtmd_input_chunks * chunks = mtmd_input_chunks_init();
    const mtmd_bitmap * bmps[] = { bmp };
    std::string out; char * res = nullptr;
    llama_sampler * smpl = nullptr;
    do {
        if (mtmd_tokenize(h->mctx, chunks, &txt, bmps, 1) != 0) { set_err(err, err_len, "не удалось разобрать запрос"); break; }
        llama_pos n_past = 0;
        if (mtmd_helper_eval_chunks(h->mctx, h->lctx, chunks, 0, 0, h->n_batch, true, &n_past) != 0) { set_err(err, err_len, "не хватило контекста или памяти на картинку"); break; }
        smpl = llama_sampler_chain_init(llama_sampler_chain_default_params());
        llama_sampler_chain_add(smpl, llama_sampler_init_greedy());          // без случайности: одинаковый ответ на одинаковый вопрос
        const llama_vocab * vocab = llama_model_get_vocab(h->model);
        for (int i = 0; i < max_tokens && !h->stop; i++) {
            llama_token tok = llama_sampler_sample(smpl, h->lctx, -1);
            if (llama_vocab_is_eog(vocab, tok)) break;
            char piece[256]; int k = llama_token_to_piece(vocab, tok, piece, sizeof(piece), 0, true);
            if (k > 0) { out.append(piece, k); if (on_token) { std::string p(piece, k); if (on_token(p.c_str(), user)) h->stop = true; } }
            llama_batch b = llama_batch_get_one(&tok, 1);
            if (llama_decode(h->lctx, b) != 0) { set_err(err, err_len, "ошибка вычисления"); break; }
        }
        res = (char *) std::malloc(out.size() + 1); std::memcpy(res, out.c_str(), out.size() + 1);
    } while (false);
    if (smpl) llama_sampler_free(smpl);
    mtmd_input_chunks_free(chunks);
    mtmd_bitmap_free(bmp);
    return res;
}

extern "C" void fresa_stop(fresa_llm * h) { if (h) h->stop = true; }
extern "C" void fresa_free(fresa_llm * h) {
    if (!h) return;
    if (h->mctx) mtmd_free(h->mctx);
    if (h->lctx) llama_free(h->lctx);
    if (h->model) llama_model_free(h->model);
    delete h;
}
extern "C" void fresa_free_str(char * s) { std::free(s); }
