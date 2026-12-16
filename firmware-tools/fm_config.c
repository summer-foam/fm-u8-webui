#include "fm_config.h"
#include "fm_common.h"

#include <arpa/inet.h>
#include <ctype.h>
#include <stdlib.h>
#include <string.h>
#include <sys/statvfs.h>
#include <unistd.h>

enum field_kind { NUMBER, TEXT, MODE, HOST, IDENT, URL, SECRET, HOSTS, KEYS };
struct field {
    const char *api, *key, *initial;
    enum field_kind kind;
    int min, max;
};
#define N(api, key, init, min, max) {api, key, init, NUMBER, min, max}
#define S(api, key, init, kind, max) {api, key, init, kind, 0, max}
#define B(api, key, init) N(api, key, init, 0, 1)
static const struct field wifi[] = {
    B("enable", "WIFI_RF_ENABLE", "0"), N("power_pct", "WIFI_POWER_PCT", "40", 10, 100),
    S("bw_mode", "WIFI_BW_MODE", "auto40", MODE, 7), B("short_gi", "WIFI_SHORT_GI", "1"), {0}
};
static const struct field network[] = {
    B("ttl_enable", "TTL_ENABLE", "0"), N("ttl_value", "TTL_VALUE", "64", 1, 255),
    B("fastnat_https", "FASTNAT_HTTPS", "0"), B("adblock_enable", "ADBLOCK_ENABLE", "0"),
    B("custom_hosts_enable", "CUSTOM_HOSTS_ENABLE", "0"),
    S("custom_hosts", "custom_hosts.conf", "", HOSTS, 8192), {0}
};
static const struct field watchdog[] = {
    B("enable", "WATCHDOG_ENABLE", "0"), B("ntp_auto", "NTP_AUTO", "0"),
    N("interval", "WATCHDOG_INTERVAL", "60", 10, 3600),
    N("fail_count", "WATCHDOG_FAIL_COUNT", "3", 2, 20),
    B("allow_reboot", "WATCHDOG_ALLOW_REBOOT", "0"), B("log_trim_enable", "LOG_TRIM_ENABLE", "0"), {0}
};
static const struct field sms[] = {
    B("enable", "SMSFWD_ENABLE", "0"), B("bark_enable", "bark_enable", "0"),
    S("bark_url", "bark_url", "https://api.day.app", URL, 256),
    S("bark_key", "bark_key", "", SECRET, 128),
    S("bark_group", "bark_group", "", TEXT, 80), S("bark_sound", "bark_sound", "", TEXT, 80),
    B("tg_enable", "tg_enable", "0"),
    S("tg_api_base", "tg_api_base", "https://api.telegram.org", URL, 256),
    S("tg_token", "tg_token", "", SECRET, 128), S("tg_chat_id", "tg_chat_id", "", TEXT, 80),
    B("highlight_code", "highlight_code", "1"), B("tls_insecure", "tls_insecure", "0"), {0}
};
static const struct field ssh[] = {
    B("enable", "SSH_ENABLE", "0"), B("allow_password", "allow_password", "0"),
    S("pubkey", "authorized_keys", "", KEYS, 8192),
    B("tunnel_enable", "tunnel_enable", "0"), S("tunnel_host", "tunnel_host", "", HOST, 253),
    N("tunnel_port", "tunnel_port", "22", 1, 65535),
    S("tunnel_user", "tunnel_user", "", IDENT, 64),
    N("tunnel_remote_web", "tunnel_remote_web", "8080", 1, 65535),
    N("tunnel_remote_ssh", "tunnel_remote_ssh", "2222", 1, 65535), {0}
};
static const struct field socks[] = {
    B("enable", "SOCKS_ENABLE", "0"), N("port", "port", "1080", 1, 65535),
    S("user", "user", "", TEXT, 255), S("pass", "pass", "", SECRET, 255), {0}
};

struct section {
    const char *name, *config, *service, *apply;
    const struct field *fields;
};
static const struct section sections[] = {
    {"wifi_rf", NULL, NULL, "apply_wifi_rf.sh", wifi},
    {"net", NULL, NULL, "apply_net.sh", network},
    {"watchdog", NULL, "netwatch", NULL, watchdog},
    {"smsfwd", "smsfwd.conf", "smsd-fwd", NULL, sms},
    {"ssh", "ssh.conf", "dropbear", NULL, ssh},
    {"socks", "socks.conf", "microsocks", NULL, socks},
};

struct entry { char *key, *value; int string; };

static int hex_digit(unsigned char c)
{
    if (c >= '0' && c <= '9') return c - '0';
    c |= 32;
    return c >= 'a' && c <= 'f' ? c - 'a' + 10 : -1;
}

static unsigned code_unit(char **p)
{
    unsigned v = 0;
    for (int i = 0; i < 4; i++) {
        int d = hex_digit((unsigned char)**p);
        if (d < 0) return 0;
        (*p)++;
        v = v * 16 + (unsigned)d;
    }
    return v;
}

static char *json_string(char **cursor)
{
    if (**cursor != '"') return NULL;
    char *start = ++*cursor, *write = start;
    while (**cursor && **cursor != '"') {
        unsigned char c = (unsigned char)*(*cursor)++;
        if (c < 32) return NULL;
        if (c == '\\') {
            c = (unsigned char)**cursor;
            if (!c) return NULL;
            (*cursor)++;
            switch (c) {
            case '"': case '\\': case '/': break;
            case 'b': c = '\b'; break;
            case 'f': c = '\f'; break;
            case 'n': c = '\n'; break;
            case 'r': c = '\r'; break;
            case 't': c = '\t'; break;
            case 'u': {
                unsigned v = code_unit(cursor);
                if (v >= 0xd800 && v <= 0xdbff) {
                    if (strncmp(*cursor, "\\u", 2)) return NULL;
                    *cursor += 2;
                    unsigned low = code_unit(cursor);
                    if (low < 0xdc00 || low > 0xdfff) return NULL;
                    v = 0x10000 + ((v - 0xd800) << 10) + low - 0xdc00;
                }
                if (!v || (v >= 0xdc00 && v <= 0xdfff)) return NULL;
                if (v > 0xffff) {
                    *write++ = (char)(0xf0 | (v >> 18));
                    *write++ = (char)(0x80 | ((v >> 12) & 63));
                } else if (v > 0x7ff) {
                    *write++ = (char)(0xe0 | (v >> 12));
                } else if (v > 127) {
                    *write++ = (char)(0xc0 | (v >> 6));
                }
                if (v > 0x7ff) *write++ = (char)(0x80 | ((v >> 6) & 63));
                c = (unsigned char)(v > 127 ? 0x80 | (v & 63) : v);
                break;
            }
            default: return NULL;
            }
        }
        *write++ = (char)c;
    }
    if (**cursor != '"') return NULL;
    (*cursor)++;
    *write = 0;
    return start;
}

static char *ws(char *p)
{
    return p + strspn(p, " \t\r\n");
}

static int parse(char *json, struct entry *items, int limit)
{
    char *p = ws(json);
    if (*p++ != '{') return -1;
    p = ws(p);
    if (*p == '}') return *ws(p + 1) ? -1 : 0;
    int count = 0;
    while (count < limit) {
        char *key = json_string(&p);
        if (!key) return -1;
        for (int i = 0; i < count; i++)
            if (!strcmp(items[i].key, key)) return -1;
        p = ws(p);
        if (*p++ != ':') return -1;
        p = ws(p);
        int string = *p == '"', numeric = 0;
        char *value = p;
        if (string) {
            value = json_string(&p);
            if (!value) return -1;
        } else if (!strncmp(p, "true", 4)) {
            value = "1";
            p += 4;
        } else if (!strncmp(p, "false", 5)) {
            value = "0";
            p += 5;
        } else {
            numeric = 1;
            p += strspn(p, "0123456789");
            if (p == value) return -1;
        }
        char *end = p;
        p = ws(p);
        char separator = *p++;
        if (numeric)
            *end = 0;
        items[count++] = (struct entry){key, value, string};
        if (separator == '}') return *ws(p) ? -1 : count;
        if (separator != ',') return -1;
        p = ws(p);
    }
    return -1;
}

int fm_password(char *json, char out[257])
{
    struct entry entry;
    if (parse(json, &entry, 1) != 1 || strcmp(entry.key, "password") || !entry.string ||
        !*entry.value || strlen(entry.value) > 256)
        return -1;
    strcpy(out, entry.value);
    return 0;
}

static int hostname_list(const char *text)
{
    char line[320];
    while (*text) {
        size_t length = strcspn(text, "\n");
        if (length >= sizeof line) return 0;
        memcpy(line, text, length);
        line[length] = 0;
        if (length && line[length - 1] == '\r') return 0;
        if (length) {
            if (strncmp(line, "address=/", 9)) return 0;
            char *slash = strchr(line + 9, '/');
            if (!slash) return 0;
            *slash++ = 0;
            struct in_addr addr;
            if (!fm_host(line + 9) || inet_pton(AF_INET, slash, &addr) != 1) return 0;
        }
        text += length + (text[length] == '\n');
    }
    return 1;
}

static int key_blob(const char *base64, size_t len, const char *algorithm)
{
    static const char alphabet[] = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    unsigned char raw[1040];
    unsigned accum = 0, bits = 0;
    size_t size = 0, index = 0;
    if (len % 4 || len < 40 || len > sizeof raw * 4 / 3) return 0;
    while (index < len && base64[index] != '=') {
        const char *value = strchr(alphabet, base64[index++]);
        if (!value) return 0;
        accum = (accum << 6) | (unsigned)(value - alphabet);
        bits += 6;
        if (bits >= 8) {
            bits -= 8;
            raw[size++] = (unsigned char)(accum >> bits);
        }
    }
    size_t padding = len - index;
    if (padding > 2 || padding != bits / 2 || (accum & ((1U << bits) - 1))) return 0;
    while (index < len) if (base64[index++] != '=') return 0;
    size_t position = 0;
    int fields = !strcmp(algorithm, "ssh-ed25519") ? 2 : 3;
    for (int i = 0; i < fields; i++) {
        if (size - position < 4 || raw[position] || raw[position + 1]) return 0;
        size_t n = ((size_t)raw[position + 2] << 8) | raw[position + 3];
        position += 4;
        if (!n || n > size - position) return 0;
        if (i == 0) {
            if (n != strlen(algorithm) || memcmp(raw + position, algorithm, n)) return 0;
        } else if (fields == 2) {
            if (n != 32) return 0;
        } else {
            if ((raw[position] & 128) || (!raw[position] && (n < 2 || !(raw[position + 1] & 128)))) return 0;
        }
        position += n;
    }
    return position == size;
}

static int key_list(const char *text)
{
    while (*text) {
        if (*text == '\n') { text++; continue; }
        const char *algorithm;
        size_t len = strcspn(text, " \t\n");
        if (len == 11 && !strncmp(text, "ssh-ed25519", len)) algorithm = "ssh-ed25519";
        else if (len == 7 && !strncmp(text, "ssh-rsa", len)) algorithm = "ssh-rsa";
        else return 0;
        const char *data = text + len;
        data += strspn(data, " \t");
        size_t size = strcspn(data, " \t\n");
        if (!key_blob(data, size, algorithm)) return 0;
        text = data + size;
        if (*text && *text != '\n' && *text != ' ' && *text != '\t') return 0;
        while (*text && *text != '\n') {
            if ((unsigned char)*text < 32 && *text != '\t') return 0;
            text++;
        }
    }
    return 1;
}

static int url(const char *value)
{
    const char *host = !strncmp(value, "https://", 8) ? value + 8 :
        !strncmp(value, "http://", 7) ? value + 7 : NULL;
    if (!host) return 0;
    size_t len = strcspn(host, ":/");
    char name[254];
    if (len >= sizeof name) return 0;
    memcpy(name, host, len);
    name[len] = 0;
    if (!fm_host(name)) return 0;
    const char *tail = host + len;
    if (*tail == ':') {
        char port[6];
        len = strcspn(++tail, "/");
        if (len >= sizeof port) return 0;
        memcpy(port, tail, len);
        port[len] = 0;
        if (fm_number(port, 1, 65535) < 0) return 0;
        tail += len;
    }
    return strspn(tail, "/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~") == strlen(tail);
}

static int valid(const struct field *field, const struct entry *value)
{
    const char *p = value->value;
    if (strlen(p) > (size_t)field->max && field->kind != NUMBER) return 0;
    if (field->kind == NUMBER) return fm_number(p, field->min, field->max) >= 0;
    if (!value->string) return 0;
    switch (field->kind) {
    case MODE: return !strcmp(p, "20") || !strcmp(p, "auto40") || !strcmp(p, "force40");
    case HOST: return !*p || fm_host(p);
    case IDENT: return *p != '-' && strspn(p, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_.-") == strlen(p);
    case URL: return url(p);
    case HOSTS: return hostname_list(p);
    case KEYS: return key_list(p);
    case SECRET:
        if (strcmp(field->api, "pass"))
            return strspn(p, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_:-") == strlen(p);
        /* SOCKS passwords are opaque strings stored as plain key/value data. */
        /* fall through */
    case TEXT:
        for (; *p; p++) if ((unsigned char)*p < 32 || *p == 127) return 0;
        return 1;
    case NUMBER: break;
    }
    return 0;
}

static void path_for(char path[128], const char *name)
{
    snprintf(path, 128, "%s%s", ETC, name);
}

static int service(const char *name, const char *action, char out[32])
{
    const char *args[] = {"sh", SCRIPTS "svc_ctrl.sh", name, action, NULL};
    return fm_exec("/bin/sh", args, out, out ? 32 : 0);
}

static const char *read_default(const char *config, const struct field *f, char value[8193])
{
    return fm_value(config, f->key, value, 8193) ? f->initial : value;
}

static int append_assignment(char *out, size_t cap, const char *key, const char *value)
{
    size_t len = strlen(out);
    int added = snprintf(out + len, cap - len, "%s=%s\n", key, value);
    return added >= 0 && (size_t)added < cap - len;
}

static int update_assignment(char *out, size_t cap, const char *key, const char *value)
{
    char *line = out;
    size_t len = strlen(key);
    while (*line) {
        size_t count = strcspn(line, "\n");
        if (count > len && !strncmp(line, key, len) && line[len] == '=') {
            char *next = line + count + (line[count] == '\n');
            memmove(line, next, strlen(next) + 1);
            continue;
        }
        line += count + (line[count] == '\n');
    }
    return append_assignment(out, cap, key, value);
}

static int apply(const struct section *group, int enabled)
{
    if (group->apply) {
        char script[128];
        snprintf(script, sizeof script, "%s%s", SCRIPTS, group->apply);
        const char *args[] = {"sh", script, NULL};
        return fm_exec("/bin/sh", args, NULL, 0);
    }
    return service(group->service, enabled ? "restart" : "stop", NULL);
}

static int enabled_file(const struct section *group, const char *config)
{
    char value[32];
    for (const struct field *f = group->fields; f->api; f++) {
        if (f != group->fields && (group->fields != watchdog ||
            (strcmp(f->api, "ntp_auto") && strcmp(f->api, "log_trim_enable")))) continue;
        if (!fm_value(config, f->key, value, sizeof value) && !strcmp(value, "1")) return 1;
    }
    return 0;
}

int fm_configure(const char *section, char *json)
{
    const struct section *group = NULL;
    for (size_t i = 0; i < sizeof sections / sizeof *sections; i++)
        if (!strcmp(section, sections[i].name)) group = &sections[i];
    if (!group) return 404;
    struct entry items[16];
    int count = parse(json, items, 16);
    if (count <= 0) return 400;

    char old_env[4096], env[4096], old_config[4096], config[4096] = "", config_path[128];
    char old_extra[8193], extra_path[128];
    const char *extra = NULL;
    int had_config = 0, had_extra = 0;
    if (fm_read(ETC "config.env", old_env, sizeof old_env)) return 500;
    strcpy(env, old_env);
    if (group->config) {
        path_for(config_path, group->config);
        had_config = access(config_path, F_OK) == 0;
        if (had_config && fm_read(config_path, old_config, sizeof old_config)) return 500;
        if (had_config) strcpy(config, old_config);
    }

    for (int i = 0; i < count; i++) {
        struct entry *item = &items[i];
        int clear = !strncmp(item->key, "clear_", 6);
        const char *key = item->key + (clear ? 6 : 0);
        const struct field *f = group->fields;
        while (f->api && strcmp(f->api, key)) f++;
        if (!f->api) return 400;
        if (clear) {
            if (f->kind != SECRET || strcmp(item->value, "1") || group->fields != sms) return 400;
            for (int j = 0; j < count; j++)
                if (!strcmp(items[j].key, key) && *items[j].value) return 400;
        } else if (!valid(f, item)) {
            return 400;
        }
        if (f->kind == HOSTS || f->kind == KEYS) {
            path_for(extra_path, f->key);
            had_extra = access(extra_path, F_OK) == 0;
            if (had_extra && fm_read(extra_path, old_extra, sizeof old_extra)) return 500;
            extra = item->value;
        } else if (f->kind != SECRET || clear || *item->value) {
            char *dest = isupper((unsigned char)*f->key) ? env : config;
            size_t cap = dest == env ? sizeof env : sizeof config;
            if (!update_assignment(dest, cap, f->key, clear ? "" : item->value)) return 400;
        }
    }

    int enabled = group->service && enabled_file(group, env);
    char a[256], b[256];
    if (enabled && group->fields == socks &&
        (fm_value(config, "user", a, sizeof a) || !*a || fm_value(config, "pass", b, sizeof b) || !*b)) return 400;
    if (enabled && group->fields == ssh && !fm_value(config, "tunnel_enable", a, sizeof a) && !strcmp(a, "1")) {
        char host[254], user[65];
        if (fm_value(config, "tunnel_host", host, sizeof host) || !fm_host(host) ||
            fm_value(config, "tunnel_user", user, sizeof user) || !*user ||
            access(CUSTOM "/hostkeys/tunnel_identity", R_OK) || access(CUSTOM "/hostkeys/known_hosts", R_OK)) return 400;
    }

    int config_written = 0, extra_written = 0, env_written = 0;
    if (group->config && (!had_config || strcmp(old_config, config))) {
        if (fm_write(config_path, config)) goto rollback;
        config_written = 1;
    }
    if (extra && (!had_extra || strcmp(old_extra, extra))) {
        if (fm_write(extra_path, extra)) goto rollback;
        extra_written = 1;
    }
    if (strcmp(old_env, env)) {
        if (fm_write(ETC "config.env", env)) goto rollback;
        env_written = 1;
    }
    if (!apply(group, enabled)) return 200;
rollback:
    if (config_written) {
        if (had_config) fm_write(config_path, old_config);
        else unlink(config_path);
    }
    if (extra_written) {
        if (had_extra) fm_write(extra_path, old_extra);
        else unlink(extra_path);
    }
    if (env_written) fm_write(ETC "config.env", old_env);
    if (config_written || extra_written || env_written) apply(group, enabled_file(group, old_env));
    return 500;
}

static void live_number(FILE *out, const char *key, const char *value)
{
    int result = fm_number(value, 0, 2147483647);
    if (result < 0) fprintf(out, ",\"%s\":null", key);
    else fprintf(out, ",\"%s\":%d", key, result);
}

static long free_kib(const char *path)
{
    struct statvfs stat;
    return statvfs(path, &stat) == 0 ? (long)((unsigned long long)stat.f_bavail * stat.f_frsize / 1024) : -1;
}

static void system_status(FILE *out)
{
    char time_text[40] = "", line[128];
    long total = 0, free = 0, buffers = 0, cached = 0, swap = 0, swap_free = 0;
    FILE *mem = fopen("/proc/meminfo", "r");
    if (mem) {
        while (fgets(line, sizeof line, mem)) {
            if (sscanf(line, "MemTotal: %ld", &total) == 1 || sscanf(line, "MemFree: %ld", &free) == 1 ||
                sscanf(line, "Buffers: %ld", &buffers) == 1 || sscanf(line, "Cached: %ld", &cached) == 1 ||
                sscanf(line, "SwapTotal: %ld", &swap) == 1 || sscanf(line, "SwapFree: %ld", &swap_free) == 1)
                continue;
        }
        fclose(mem);
    }
    time_t now = time(NULL);
    struct tm utc = {0};
    if (gmtime_r(&now, &utc)) strftime(time_text, sizeof time_text, "%Y-%m-%dT%H:%M:%SZ", &utc);
    fprintf(out, ",\"sys\":{\"mem_total_kb\":%ld,\"mem_avail_kb\":%ld,\"swap_used_kb\":%ld,"
                 "\"root_free_kb\":%ld,\"data_free_kb\":%ld,\"date_iso\":",
            total, free + buffers + cached, swap - swap_free, free_kib("/"), free_kib("/mnt/userdata"));
    fm_json(out, time_text);
    fprintf(out, ",\"year\":%d,\"uptime_sec\":%ld}", utc.tm_year + 1900, fm_now());
}

static unsigned count_items(const char *path, int hosts)
{
    FILE *file = fopen(path, "r");
    if (!file) return 0;
    unsigned count = 0;
    char line[1024];
    while (fgets(line, sizeof line, file)) {
        char *start = ws(line);
        if (!*start || *start == '#') continue;
        if (!hosts) { count++; continue; }
        start += strcspn(start, " \t\r\n");
        while (*(start = ws(start)) && *start != '#') {
            count++;
            start += strcspn(start, " \t\r\n");
        }
    }
    fclose(file);
    return count;
}

void fm_status(FILE *out)
{
    char env[4096], config[4096], value[8193], path[128];
    fm_read(ETC "config.env", env, sizeof env);
    fputs("{", out);
    for (size_t i = 0; i < sizeof sections / sizeof *sections; i++) {
        const struct section *group = &sections[i];
        config[0] = 0;
        if (group->config) {
            path_for(path, group->config);
            fm_read(path, config, sizeof config);
        }
        fprintf(out, "%s\"%s\":{", i ? "," : "", group->name);
        for (const struct field *f = group->fields; f->api; f++) {
            const char *v = read_default(isupper((unsigned char)*f->key) ? env : config, f, value);
            if (f->kind == HOSTS || f->kind == KEYS) {
                path_for(path, f->key);
                fm_read(path, value, sizeof value);
                v = value;
                if (f->kind == HOSTS) {
                    char *write = value;
                    for (char *line = value; *line;) {
                        size_t n = strcspn(line, "\n");
                        n += line[n] == '\n';
                        if (!strncmp(line, "address=/", 9)) {
                            memmove(write, line, n);
                            write += n;
                        }
                        line += n;
                    }
                    *write = 0;
                }
            }
            if (f != group->fields) fputc(',', out);
            if (f->kind == SECRET) {
                fprintf(out, "\"%s_set\":%s", f->api, *v ? "true" : "false");
            } else if (f->kind == KEYS) {
                fprintf(out, "\"pubkey_count\":%u,\"pubkey_preview\":", count_items(path, 0));
                value[strcspn(value, "\r\n")] = 0;
                if (strlen(value) > 100) value[100] = 0;
                fm_json(out, value);
            } else {
                fprintf(out, "\"%s\":", f->api);
                if (f->kind == NUMBER) {
                    int n = fm_number(v, f->min, f->max);
                    fprintf(out, "%d", n < 0 ? atoi(f->initial) : n);
                } else fm_json(out, v);
            }
        }
        if (group->service) {
            char state[32] = "";
            int running = !service(group->service, "status", state) && !strcmp(state, "running");
            fprintf(out, ",\"running\":%s", running ? "true" : "false");
        }
        if (group->fields == wifi) {
            const char *items[][2] = {{"live_power_pct", "powerpercent"}, {"live_use40m", "use40M"},
                {"live_coexist", "coexist"}, {"live_short_gi20", "shortGI20M"}, {"live_short_gi40", "shortGI40M"}};
            for (size_t n = 0; n < sizeof items / sizeof *items; n++) {
                const char *args[] = {"iwpriv", "wlan0", "get_mib", items[n][1], NULL};
                value[0] = 0;
                fm_exec("/bin/iwpriv", args, value, 128);
                char *p = strstr(value, "get_mib:");
                if (p) { p = ws(p + 8); p[strspn(p, "0123456789")] = 0; }
                live_number(out, items[n][0], p ? p : "");
            }
        } else if (group->fields == network) {
            fm_read("/proc/net/fastnat_level", value, sizeof value);
            char *delimiter = strchr(value, ':');
            char *p = ws(delimiter ? delimiter + 1 : value);
            p[strspn(p, "0123456789")] = 0;
            live_number(out, "fastnat_level_live", p);
            fprintf(out, ",\"adblock_count\":%u", count_items(ETC "adblock.hosts", 1));
        } else if (group->fields == watchdog || group->fields == sms) {
            int is_watchdog = group->fields == watchdog;
            fprintf(out, ",\"%s\":", is_watchdog ? "last_event" : "last_status");
            fm_read(is_watchdog ? "/tmp/netwatch.status" : "/tmp/smsfwd.status", value, 512);
            value[strcspn(value, "\r\n")] = 0;
            fm_json(out, value);
        } else if (group->fields == ssh) {
            fm_read("/tmp/fm-ext-services/tunnel.pid", value, 32);
            value[strcspn(value, "\r\n")] = 0;
            int pid = fm_number(value, 2, 32768);
            snprintf(path, sizeof path, "/proc/%d/comm", pid);
            fm_read(path, value, 32);
            fprintf(out, ",\"tunnel_running\":%s", !strcmp(value, "dbclient\n") ? "true" : "false");
        }
        fputc('}', out);
    }
    system_status(out);
    fputc('}', out);
}
