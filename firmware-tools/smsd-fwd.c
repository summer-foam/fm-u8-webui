#include "fm_common.h"
#include "sms_http.h"

#include <ctype.h>
#include <errno.h>
#include <signal.h>
#include <sqlite3.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/stat.h>
#include <sys/wait.h>
#include <unistd.h>

#define SMS_DB "/etc_rw/sms.db"
#define SMS_STATE ETC "smsfwd.state"
#define SMS_STATUS "/tmp/smsfwd.status"
#define QUEUE_SIZE 6

static const char *const channel_names[] = {"bark", "telegram"};
static const unsigned delays[] = {5, 15, 60, 300};
static volatile sig_atomic_t stop;

struct options {
    int enabled[2], insecure, highlight;
    char url[2][257], credential[2][129], group[81], sound[81], chat[81];
};
struct message {
    sqlite3_int64 id;
    char *text;
    char title[144], code[9];
};
struct result {
    int status, elapsed_ms;
    char error[32];
};
struct retry {
    unsigned attempts;
    long next;
    int done;
};
struct pending {
    struct message message;
    struct retry retry[2];
};
struct worker {
    pid_t pid;
    int fd, index;
};

static void terminate(int sig)
{
    (void)sig;
    stop = 1;
}

static int flag(const char *cfg, const char *key, int fallback)
{
    char value[4];
    return fm_value(cfg, key, value, sizeof value) ? fallback : !strcmp(value, "1");
}

static int options(struct options *opt)
{
    char cfg[4096];
    if (fm_read(ETC "smsfwd.conf", cfg, sizeof cfg) && access(ETC "smsfwd.conf", F_OK) == 0) return -1;
    opt->enabled[0] = flag(cfg, "bark_enable", 0);
    opt->enabled[1] = flag(cfg, "tg_enable", 0);
    opt->insecure = flag(cfg, "tls_insecure", 0);
    opt->highlight = flag(cfg, "highlight_code", 1);
    if (fm_value(cfg, "bark_url", opt->url[0], sizeof opt->url[0])) strcpy(opt->url[0], "https://api.day.app");
    if (fm_value(cfg, "tg_api_base", opt->url[1], sizeof opt->url[1])) strcpy(opt->url[1], "https://api.telegram.org");
    fm_value(cfg, "bark_key", opt->credential[0], sizeof opt->credential[0]);
    fm_value(cfg, "tg_token", opt->credential[1], sizeof opt->credential[1]);
    fm_value(cfg, "bark_group", opt->group, sizeof opt->group);
    fm_value(cfg, "bark_sound", opt->sound, sizeof opt->sound);
    fm_value(cfg, "tg_chat_id", opt->chat, sizeof opt->chat);
    return 0;
}

static unsigned unit(const char *text)
{
    unsigned code = 0;
    for (int i = 0; i < 4; i++) {
        unsigned c = (unsigned char)text[i];
        if (c >= '0' && c <= '9') c -= '0';
        else if ((c | 32) >= 'a' && (c | 32) <= 'f') c = (c | 32) - 'a' + 10;
        else return 0xfffd;
        code = code * 16 + c;
    }
    return code;
}

static char *decode(const char *hex, size_t size)
{
    if (size > 8192 || size % 4) return NULL;
    char *output = malloc(size + 1);
    if (!output) return NULL;
    unsigned char *at = (unsigned char *)output;
    for (size_t i = 0; i < size; i += 4) {
        unsigned code = unit(hex + i);
        if (code >= 0xd800 && code <= 0xdbff && i + 4 < size) {
            unsigned low = unit(hex + i + 4);
            if (low >= 0xdc00 && low <= 0xdfff) {
                code = 0x10000 + ((code - 0xd800) << 10) + low - 0xdc00;
                i += 4;
            }
        }
        if (!code || (code >= 0xd800 && code <= 0xdfff)) code = 0xfffd;
        if (code >= 0x10000) {
            *at++ = 0xf0 | (code >> 18);
            *at++ = 0x80 | ((code >> 12) & 63);
        } else if (code >= 0x800) *at++ = 0xe0 | (code >> 12);
        else if (code >= 0x80) *at++ = 0xc0 | (code >> 6);
        if (code >= 0x800) *at++ = 0x80 | ((code >> 6) & 63);
        *at++ = code >= 0x80 ? 0x80 | (code & 63) : code;
    }
    *at = 0;
    return output;
}

static int word(unsigned char c)
{
    return (c < 128 && isalnum(c)) || c == '_';
}

static const char *keyword_end(const char *text)
{
    static const char *const keywords[] = {"验证码", "校验码", "动态码", "动态密码", "确认码", "激活码",
        "安全码", "认证码", "取件码", "verification code", "verification", "code", "otp", "pin"};
    for (const char *p = text; *p; p++) {
        for (size_t i = 0; i < sizeof keywords / sizeof *keywords; i++) {
            const char *key = keywords[i];
            size_t len = strlen(key);
            if (strncasecmp(p, key, len)) continue;
            if (i >= 11 && ((p > text && word((unsigned char)p[-1])) || word((unsigned char)p[len]))) continue;
            return p + len;
        }
    }
    return NULL;
}

static const char *before_digit(const char *p, int max)
{
    int width = 0;
    while (*p && !isdigit((unsigned char)*p) && width <= max) {
        unsigned char c = (unsigned char)*p++;
        if ((c & 192) != 128) width += c >= 240 ? 2 : 1;
    }
    return width <= max ? p : "";
}

static void code_extract(const char *text, char code[9])
{
    const char *after = keyword_end(text);
    code[0] = 0;
    if (!after) return;
    after = before_digit(after, 15);
    size_t len = strspn(after, "0123456789");
    if (len >= 4 && len <= 8) { memcpy(code, after, len); code[len] = 0; return; }

    const char *only = NULL;
    size_t only_len = 0, matches = 0;
    for (const char *p = text; *(p += strcspn(p, "0123456789")); p += len) {
        len = strspn(p, "0123456789");
        if (len < 4 || len > 8) continue;
        const char *q = p + len;
        for (int width = 0; *q && !isdigit((unsigned char)*q) && width <= 10;) {
            static const char *const suffix[] = {"是你的", "是您的", "为您的", "为你的", "is your"};
            for (size_t i = 0; i < sizeof suffix / sizeof *suffix; i++) {
                if (!strncasecmp(q, suffix[i], strlen(suffix[i]))) {
                    memcpy(code, p, len);
                    code[len] = 0;
                    return;
                }
            }
            unsigned char c = (unsigned char)*q++;
            if ((c & 192) != 128) width += c >= 240 ? 2 : 1;
        }
        only = p;
        only_len = len;
        matches++;
    }
    if (matches == 1) { memcpy(code, only, only_len); code[only_len] = 0; }
}

static void html(FILE *out, const char *text)
{
    for (; *text; text++) {
        switch (*text) {
        case '&': fputs("&amp;", out); break;
        case '<': fputs("&lt;", out); break;
        case '>': fputs("&gt;", out); break;
        case '"': fputs("&quot;", out); break;
        default: fputc((unsigned char)*text, out); break;
        }
    }
}

static int telegram_text(FILE *out, const struct message *sms, int highlight)
{
    char *text = NULL;
    size_t len = 0;
    FILE *body = open_memstream(&text, &len);
    if (!body) return -1;
    fputs("<b>", body);
    html(body, sms->title);
    fputs("</b>\n", body);
    html(body, sms->text);
    if (highlight && *sms->code) fprintf(body, "\n验证码 <code>%s</code>", sms->code);
    int failed = ferror(body);
    failed |= fclose(body) != 0;
    if (!failed) fm_json(out, text);
    free(text);
    return failed ? -1 : 0;
}

static struct delivery deliver(const struct options *opt, const struct message *sms, int channel)
{
    if (!*opt->credential[channel] || (channel && !*opt->chat))
        return (struct delivery){0, 0, "missing_credentials"};
    char *payload = NULL, path[160];
    size_t len = 0;
    FILE *out = open_memstream(&payload, &len);
    if (!out) return (struct delivery){0, 0, "allocation_failed"};
    int bad = 0;
    if (channel == 0) {
        snprintf(path, sizeof path, "/%s", opt->credential[0]);
        fputs("{\"title\":", out);
        fm_json(out, sms->title);
        fputs(",\"body\":", out);
        fm_json(out, sms->text);
        fputs(",\"group\":", out);
        fm_json(out, opt->group);
        fputs(",\"sound\":", out);
        fm_json(out, opt->sound);
        if (opt->highlight && *sms->code) fprintf(out, ",\"copy\":\"%s\"", sms->code);
    } else {
        snprintf(path, sizeof path, "/bot%s/sendMessage", opt->credential[1]);
        fputs("{\"chat_id\":", out);
        fm_json(out, opt->chat);
        fputs(",\"parse_mode\":\"HTML\",\"text\":", out);
        bad = telegram_text(out, sms, opt->highlight);
    }
    fputc('}', out);
    bad |= ferror(out);
    bad |= fclose(out) != 0;
    struct delivery res = bad ? (struct delivery){0, 0, "allocation_failed"} :
        sms_post(opt->url[channel], path, payload, opt->insecure);
    free(payload);
    return res;
}

static int start_worker(struct worker *worker, const struct options *opt, const struct message *sms, int channel, int index)
{
    int pipefd[2];
    if (pipe(pipefd)) return -1;
    pid_t pid = fork();
    if (pid == 0) {
        close(pipefd[0]);
        signal(SIGTERM, SIG_DFL);
        alarm(8);
        struct delivery delivery = deliver(opt, sms, channel);
        struct result result = {delivery.status, delivery.elapsed_ms, ""};
        snprintf(result.error, sizeof result.error, "%s", delivery.error);
        ssize_t written = write(pipefd[1], &result, sizeof result);
        _exit(written == sizeof result ? 0 : 1);
    }
    close(pipefd[1]);
    if (pid < 0) { close(pipefd[0]); return -1; }
    *worker = (struct worker){pid, pipefd[0], index};
    return 0;
}

static int finish_worker(struct worker *worker, struct result *result, int wait)
{
    int status;
    pid_t pid;
    do { pid = waitpid(worker->pid, &status, wait ? 0 : WNOHANG); } while (pid < 0 && errno == EINTR);
    if (pid == 0) return 0;
    if (pid < 0 || !WIFEXITED(status) || WEXITSTATUS(status) ||
        read(worker->fd, result, sizeof *result) != sizeof *result) {
        *result = (struct result){0, 0, "worker_failed"};
        if (pid > 0 && WIFSIGNALED(status) && WTERMSIG(status) == SIGALRM)
            *result = (struct result){0, 8000, "timeout"};
    }
    close(worker->fd);
    worker->pid = 0;
    return 1;
}

static int delivered(const struct result *result)
{
    return result->status >= 200 && result->status < 300 && !*result->error;
}

static int test_channels(const struct options *opt)
{
    struct message sms = {.text = "飞猫 FM-U8 测试 😊，验证码 123456 <test>&", .title = "FM-U8 test"};
    code_extract(sms.text, sms.code);
    struct worker workers[2] = {{0}};
    struct result results[2];
    int success = opt->enabled[0] || opt->enabled[1];
    printf("{");
    for (int i = 0; i < 2; i++) {
        results[i] = (struct result){0, 0, "disabled"};
        if (opt->enabled[i] && start_worker(&workers[i], opt, &sms, i, 0))
            results[i] = (struct result){0, 0, "worker_failed"};
    }
    for (int i = 0; i < 2; i++) {
        if (workers[i].pid) finish_worker(&workers[i], &results[i], 1);
        int ok = delivered(&results[i]);
        if (opt->enabled[i] && !ok) success = 0;
        printf("%s\"%s\":{\"ok\":%s,\"http_status\":%d,\"elapsed_ms\":%d,\"error\":",
            i ? "," : "", channel_names[i], ok ? "true" : "false", results[i].status, results[i].elapsed_ms);
        fm_json(stdout, results[i].error);
        putchar('}');
    }
    printf(",\"ok\":%s}\n", success ? "true" : "false");
    return success ? 0 : 1;
}

static int checkpoint(const char *path, sqlite3_int64 id)
{
    char output[40];
    snprintf(output, sizeof output, "%lld\n", (long long)id);
    return fm_write(path, output);
}

static const char *text_col(sqlite3_stmt *stmt, int col)
{
    const unsigned char *s = sqlite3_column_text(stmt, col);
    return s ? (const char *)s : "";
}

static int refresh(const char *db_path, const char *state_path, sqlite3_int64 *cursor, int initial,
                   struct pending queue[QUEUE_SIZE], int *count, const struct options *opt)
{
    sqlite3 *db = NULL;
    sqlite3_stmt *stmt = NULL;
    int result = -1;
    if (sqlite3_open_v2(db_path, &db, SQLITE_OPEN_READONLY, NULL) != SQLITE_OK) goto done;
    sqlite3_busy_timeout(db, 3000);
    if (initial) {
        if (sqlite3_prepare_v2(db, "SELECT coalesce(max(id),0) FROM sms", -1, &stmt, NULL) == SQLITE_OK &&
            sqlite3_step(stmt) == SQLITE_ROW) {
            *cursor = sqlite3_column_int64(stmt, 0);
            result = checkpoint(state_path, *cursor);
        }
        goto done;
    }
    static const char query[] = "SELECT id, Tag, Number, Content, Year, Month, Day, Hour, Minute, Second "
        "FROM sms WHERE id > ? AND Tag IN ('0','1') ORDER BY id ASC";
    if (sqlite3_prepare_v2(db, query, -1, &stmt, NULL) != SQLITE_OK ||
        sqlite3_bind_int64(stmt, 1, *count ? queue[*count - 1].message.id : *cursor) != SQLITE_OK) goto done;
    int step = SQLITE_ROW;
    while (*count < QUEUE_SIZE && (step = sqlite3_step(stmt)) == SQLITE_ROW) {
        struct pending *pending = &queue[*count];
        *pending = (struct pending){0};
        struct message *sms = &pending->message;
        sms->id = sqlite3_column_int64(stmt, 0);
        sms->text = decode(text_col(stmt, 3), (size_t)sqlite3_column_bytes(stmt, 3));
        if (!sms->text) goto done;
        char iccid[40];
        fm_nv("ziccid", iccid, sizeof iccid);
        int year = sqlite3_column_int(stmt, 4);
        if (year >= 0 && year < 100) year += 2000;
        snprintf(sms->title, sizeof sms->title, "FM-U8 短信 %.30s %04d-%02d-%02d %02d:%02d:%02d ICCID %.28s",
                 text_col(stmt, 2), year, sqlite3_column_int(stmt, 5), sqlite3_column_int(stmt, 6),
                 sqlite3_column_int(stmt, 7), sqlite3_column_int(stmt, 8), sqlite3_column_int(stmt, 9), iccid);
        code_extract(sms->text, sms->code);
        for (int i = 0; i < 2; i++) pending->retry[i].done = !opt->enabled[i];
        (*count)++;
    }
    result = step == SQLITE_DONE ? 0 : *count == QUEUE_SIZE ? 1 : -1;
done:
    sqlite3_finalize(stmt);
    sqlite3_close(db);
    return result;
}

static int transfer(int fd, void *data, size_t size, int writing)
{
    char *at = data;
    while (size) {
        ssize_t bytes = writing ? write(fd, at, size) : read(fd, at, size);
        if (bytes < 0 && errno == EINTR) continue;
        if (bytes <= 0) return -1;
        at += bytes;
        size -= (size_t)bytes;
    }
    return 0;
}

static int scan_database(const char *db, const char *state, sqlite3_int64 *cursor, int initial,
                         struct pending queue[QUEUE_SIZE], int *count, const struct options *opt)
{
    struct { int result, count; sqlite3_int64 cursor; } scan;
    struct { sqlite3_int64 id; size_t length; char title[144], code[9]; } row;
    int pipefd[2];
    if (pipe(pipefd)) return -1;
    pid_t child = fork();
    if (child == 0) {
        close(pipefd[0]);
        signal(SIGTERM, SIG_DFL);
        int loaded = *count;
        scan.cursor = *cursor;
        scan.result = refresh(db, state, &scan.cursor, initial, queue, &loaded, opt);
        scan.count = scan.result < 0 ? 0 : loaded - *count;
        if (transfer(pipefd[1], &scan, sizeof scan, 1)) _exit(1);
        for (int i = *count; i < *count + scan.count; i++) {
            const struct message *msg = &queue[i].message;
            row.id = msg->id;
            row.length = strlen(msg->text) + 1;
            memcpy(row.title, msg->title, sizeof row.title);
            memcpy(row.code, msg->code, sizeof row.code);
            if (transfer(pipefd[1], &row, sizeof row, 1) ||
                transfer(pipefd[1], msg->text, row.length, 1)) _exit(1);
        }
        _exit(0);
    }
    close(pipefd[1]);
    if (child < 0) { close(pipefd[0]); return -1; }
    int loaded = *count;
    int failed = transfer(pipefd[0], &scan, sizeof scan, 0);
    if (!failed && (scan.count < 0 || scan.count > QUEUE_SIZE - *count)) failed = 1;
    for (int i = 0; !failed && i < scan.count; i++) {
        failed = transfer(pipefd[0], &row, sizeof row, 0);
        if (failed || !row.length || row.length > 8193) { failed = 1; break; }
        char *text = malloc(row.length);
        if (!text || transfer(pipefd[0], text, row.length, 0)) { free(text); failed = 1; break; }
        struct pending *pending = &queue[loaded++];
        *pending = (struct pending){0};
        pending->message.id = row.id;
        pending->message.text = text;
        memcpy(pending->message.title, row.title, sizeof row.title);
        memcpy(pending->message.code, row.code, sizeof row.code);
        for (int channel = 0; channel < 2; channel++) pending->retry[channel].done = !opt->enabled[channel];
    }
    close(pipefd[0]);
    int status;
    pid_t waited;
    do { waited = waitpid(child, &status, 0); } while (waited < 0 && errno == EINTR);
    if (failed || waited != child || !WIFEXITED(status) || WEXITSTATUS(status) || scan.result < 0) {
        while (loaded > *count) free(queue[--loaded].message.text);
        return -1;
    }
    *cursor = scan.cursor;
    *count = loaded;
    return scan.result;
}

static void update_status(const char *path, const char *name, const struct result *result, unsigned attempts)
{
    char status[160];
    snprintf(status, sizeof status, "%s %s status=%d elapsed_ms=%d attempts=%u\n", name,
             delivered(result) ? "delivered" : attempts >= 10 ? "retry_exhausted" : result->error,
             result->status, result->elapsed_ms, attempts);
    fm_write(path, status);
}

static int daemon_loop(const struct options *opt, const char *db, const char *state, const char *status)
{
    struct pending queue[QUEUE_SIZE];
    struct worker workers[2] = {{0}};
    int count = 0, seen = 0, backlog = 0;
    struct stat previous = {0};
    sqlite3_int64 scan_id = 0;
    int checkpoint_gap = 0;
    char saved[40];
    int initial = fm_read(state, saved, sizeof saved) != 0;
    if (!initial) {
        char *end;
        errno = 0;
        scan_id = strtoll(saved, &end, 10);
        if (errno || scan_id < 0 || end == saved || (*end && strcmp(end, "\n"))) return 1;
    } else if (access(state, F_OK) == 0) return 1;
    fm_write(status, "idle\n");
    long next_scan = 0;
    while (!stop) {
        long now = fm_now();
        if (now >= next_scan && count < QUEUE_SIZE && (initial || opt->enabled[0] || opt->enabled[1])) {
            next_scan = now + 5;
            struct stat current;
            if (!stat(db, &current) && (initial || backlog || !seen || current.st_size != previous.st_size ||
                current.st_mtime != previous.st_mtime || current.st_mtim.tv_nsec != previous.st_mtim.tv_nsec ||
                current.st_ino != previous.st_ino)) {
                int result = scan_database(db, state, &scan_id, initial, queue, &count, opt);
                if (result >= 0) {
                    if (count) scan_id = queue[count - 1].message.id;
                    backlog = result > 0;
                    initial = 0;
                    seen = 1;
                    previous = current;
                } else fm_write(status, "database_unavailable\n");
            }
        }
        for (int channel = 0; channel < 2; channel++) {
            struct worker *worker = &workers[channel];
            struct result result;
            if (worker->pid && finish_worker(worker, &result, 0)) {
                struct retry *r = &queue[worker->index].retry[channel];
                r->done = delivered(&result);
                r->next = now + delays[r->attempts < 4 ? r->attempts - 1 : 3];
                update_status(status, channel_names[channel], &result, r->attempts);
            }
            if (worker->pid) continue;
            for (int i = 0; i < count; i++) {
                struct retry *retry = &queue[i].retry[channel];
                if (retry->done || retry->attempts >= 10 || retry->next > now) continue;
                retry->attempts++;
                if (start_worker(worker, opt, &queue[i].message, channel, i)) {
                    retry->next = now + 5;
                    result = (struct result){0, 0, "worker_failed"};
                    update_status(status, channel_names[channel], &result, retry->attempts);
                }
                break;
            }
        }
        while (count) {
            int ready = 1, success = 1;
            for (int channel = 0; channel < 2; channel++) {
                const struct retry *r = &queue[0].retry[channel];
                if (r->done) continue;
                success = 0;
                if (r->attempts < 10 || (workers[channel].pid && workers[channel].index == 0)) ready = 0;
            }
            if (!ready) break;
            if (!success) checkpoint_gap = 1;
            /* Keep polling later SMS when one delivery exhausts retries. The
             * durable checkpoint may never skip a failed delivery. */
            if (!checkpoint_gap && checkpoint(state, queue[0].message.id)) {
                fm_write(status, "checkpoint_failed\n");
                break;
            }
            free(queue[0].message.text);
            memmove(queue, queue + 1, (size_t)--count * sizeof *queue);
            for (int i = 0; i < 2; i++) if (workers[i].pid) workers[i].index--;
        }
        sleep(1);
    }
    for (int i = 0; i < 2; i++) {
        if (workers[i].pid) {
            struct result result;
            kill(workers[i].pid, SIGTERM);
            finish_worker(&workers[i], &result, 1);
        }
    }
    for (int i = 0; i < count; i++) free(queue[i].message.text);
    unlink(status);
    return 0;
}

static int tmp_path(const char *path)
{
    return !strncmp(path, "/tmp/fm-sms-test-", 17) && *strrchr(path, '/') == '/' &&
        strrchr(path, '/') == path + 4 && strlen(path) < 90;
}

int main(int argc, char **argv)
{
    struct options opt = {0};
    if (options(&opt)) return 1;
    if (argc == 2 && !strcmp(argv[1], "--test")) return test_channels(&opt);
    if (argc != 1 && !(argc == 4 && !strcmp(argv[1], "--test-db") && tmp_path(argv[2]) && tmp_path(argv[3]) &&
                       strcmp(argv[2], argv[3]))) return 2;
    signal(SIGTERM, terminate);
    signal(SIGINT, terminate);
    return daemon_loop(&opt, argc == 1 ? SMS_DB : argv[2], argc == 1 ? SMS_STATE : argv[3],
                       argc == 1 ? SMS_STATUS : "/tmp/fm-sms-test-status");
}
