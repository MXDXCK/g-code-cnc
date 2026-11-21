// Проверка обёртки fresa_core на ПК (CI, Linux x86_64) с настоящей моделью: загрузка, ответ, остановка, повтор, выгрузка.
// host_test <model.gguf> <mmproj.gguf> <картинка> [n_ctx]
#include "fresa_core.h"
#include <chrono>
#include <cstdio>
#include <cstring>
#include <fstream>
#include <iterator>
#include <string>
#include <vector>
#include <sys/resource.h>

static long rss_mb() { struct rusage u; getrusage(RUSAGE_SELF, &u); return u.ru_maxrss / 1024; }
static int stop_after(const char *, void * u) { int * n = (int *) u; return ++(*n) >= 8; }

int main(int argc, char ** argv) {
    if (argc < 4) { std::fprintf(stderr, "usage: host_test model mmproj image [n_ctx]\n"); return 2; }
    std::ifstream f(argv[3], std::ios::binary); std::vector<unsigned char> img((std::istreambuf_iterator<char>(f)), {});
    char err[512] = {0}; auto t0 = std::chrono::steady_clock::now();
    fresa_llm * h = fresa_load(argv[1], argv[2], argc > 4 ? std::atoi(argv[4]) : 4096, 4, err, sizeof err);
    if (!h) { std::printf("ЗАГРУЗКА: ошибка: %s\n", err); return 1; }
    auto ms = [&](auto t) { return (long) std::chrono::duration_cast<std::chrono::milliseconds>(std::chrono::steady_clock::now() - t).count(); };
    std::printf("ЗАГРУЗКА: %ld мс, пик ОЗУ %ld МБ\n", ms(t0), rss_mb());
    const char * q = "Read all dimension labels on this engineering drawing. Answer with a JSON list of strings only.";
    t0 = std::chrono::steady_clock::now();
    char * r = fresa_run(h, img.data(), img.size(), q, 300, nullptr, nullptr, err, sizeof err);
    if (!r) { std::printf("ОТВЕТ: ошибка: %s\n", err); return 1; }
    std::printf("ОТВЕТ (%ld мс, пик ОЗУ %ld МБ): %s\n", ms(t0), rss_mb(), r); fresa_free_str(r);
    // остановка: колбэк просит остановиться после 8 кусков — ответ должен оборваться
    int n = 0; t0 = std::chrono::steady_clock::now();
    r = fresa_run(h, img.data(), img.size(), q, 300, stop_after, &n, err, sizeof err);
    std::printf("ОСТАНОВКА: кусков %d, %ld мс, ответ «%s»\n", n, ms(t0), r ? r : "(нет)");
    bool stopped = r && n == 8; fresa_free_str(r);
    fresa_free(h);
    std::printf("ВЫГРУЗКА: готово, пик ОЗУ за всё время %ld МБ\n", rss_mb());
    return stopped ? 0 : 3;
}
