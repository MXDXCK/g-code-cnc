// Fresa: локальная Vision-модель через llama.cpp + mtmd (картинка + текст → текст). Только для ТЕСТОВОЙ сборки.
// Простой C-интерфейс: его вызывают и JNI (Android), и проверочная программа на ПК (host_test.cpp).
#pragma once
#include <stddef.h>
#ifdef __cplusplus
extern "C" {
#endif
typedef struct fresa_llm fresa_llm;
// Загрузить модель и проектор. n_ctx — контекст (по замеру 4096 хватает на картинку 1280 пикс. и ответ), n_threads — потоки CPU.
// err — буфер для текста ошибки. Возвращает NULL при ошибке.
fresa_llm * fresa_load(const char * model_path, const char * mmproj_path, int n_ctx, int n_threads, char * err, size_t err_len);
// Картинка (PNG/JPEG в памяти) + вопрос → ответ (malloc, освободить fresa_free_str). max_tokens — предел ответа.
// on_token (может быть NULL) вызывается на каждый кусок текста; вернул не 0 — остановить.
char * fresa_run(fresa_llm * h, const unsigned char * img, size_t img_len, const char * prompt, int max_tokens,
                 int (*on_token)(const char * piece, void * user), void * user, char * err, size_t err_len);
void fresa_stop(fresa_llm * h);       // остановить идущий fresa_run (из другого потока)
void fresa_free(fresa_llm * h);       // выгрузить модель, освободить память
void fresa_free_str(char * s);
#ifdef __cplusplus
}
#endif
