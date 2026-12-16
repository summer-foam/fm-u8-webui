#include "fm_common.h"
#include "fm_config.h"

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <poll.h>
#include <signal.h>
#include <stdlib.h>
#include <string.h>
#include <strings.h>
#include <sys/socket.h>
#include <sys/time.h>
#include <unistd.h>

#define CLIENTS 4
#define REQUEST_LIMIT 12288
#define HEADER_LIMIT 2048

static char lan[16], domain[254];
static struct { char value[65]; long until; } tokens[4];
static volatile sig_atomic_t stop;

static void terminated(int sig)
{
    (void)sig;
    stop = 1;
}

static int logged_in(void)
{
    char state[32];
    if (!fm_nv("loginfo", state, sizeof state) && !strcmp(state, "ok")) return 1;
    memset(tokens, 0, sizeof tokens);
    return 0;
}

static int equal(const char *a, const char *b, size_t length)
{
    volatile unsigned diff = 0;
    for (size_t i = 0; i < length; i++) diff |= (unsigned char)a[i] ^ (unsigned char)b[i];
    return diff == 0;
}

static int check_token(const char *candidate)
{
    long now = fm_now();
    if (!candidate || strlen(candidate) != 64 || now < 0) return 0;
    for (size_t i = 0; i < sizeof tokens / sizeof *tokens; i++) {
        if (tokens[i].until > now && equal(tokens[i].value, candidate, 64)) {
            tokens[i].until = now + 1800;
            return 1;
        }
    }
    return 0;
}

static const char *new_token(void)
{
    unsigned char random[32];
    int fd = open("/dev/urandom", O_RDONLY);
    if (fd < 0) return NULL;
    ssize_t size = read(fd, random, sizeof random);
    close(fd);
    long now = fm_now();
    if (size != sizeof random || now < 0) return NULL;
    size_t slot = 0;
    for (size_t i = 1; i < sizeof tokens / sizeof *tokens; i++)
        if (tokens[i].until < tokens[slot].until) slot = i;
    for (size_t i = 0; i < sizeof random; i++)
        snprintf(tokens[slot].value + i * 2, 3, "%02x", (unsigned)random[i]);
    tokens[slot].until = now + 1800;
    return tokens[slot].value;
}

static int accept_origin(const char *origin)
{
    if (!origin) return 1;
    if (strncmp(origin, "http://", 7)) return 0;
    origin += 7;
    return !strcmp(origin, lan) || (*domain && !strcasecmp(origin, domain));
}

static int transmit(int fd, const char *data, size_t size)
{
    while (size) {
        ssize_t sent = send(fd, data, size, MSG_NOSIGNAL);
        if (sent < 0 && errno == EINTR) continue;
        if (sent <= 0) return -1;
        data += sent;
        size -= (size_t)sent;
    }
    return 0;
}

static void respond(int fd, int code, const char *origin, const char *data)
{
    const char *reason = "Bad Request", *error = "invalid_request";
    switch (code) {
    case 200: reason = "OK"; error = NULL; break;
    case 204: reason = "No Content"; error = NULL; break;
    case 401: reason = "Unauthorized"; error = "unauthorized"; break;
    case 403: reason = "Forbidden"; error = "origin_denied"; break;
    case 404: reason = "Not Found"; error = "not_found"; break;
    case 405: reason = "Method Not Allowed"; error = "method_not_allowed"; break;
    case 413: reason = "Payload Too Large"; error = "payload_too_large"; break;
    case 500: reason = "Internal Server Error"; error = "operation_failed"; break;
    case 502: reason = "Bad Gateway"; error = "upstream_failed"; break;
    }
    char fallback[80], header[768];
    if (!data) {
        if (error) snprintf(fallback, sizeof fallback, "{\"ok\":false,\"error\":\"%s\"}", error);
        data = error ? fallback : code == 204 ? "" : "{\"ok\":true}";
    }
    size_t size = strlen(data);
    int len = snprintf(header, sizeof header, "HTTP/1.1 %d %s\r\nContent-Type: application/json; charset=utf-8\r\n"
                       "Cache-Control: no-store\r\nConnection: close\r\nVary: Origin\r\nContent-Length: %zu\r\n"
                       "%s%s%s\r\n", code, reason, size, origin ? "Access-Control-Allow-Origin: " : "",
                       origin ? origin : "", origin ? "\r\nAccess-Control-Allow-Methods: GET, POST, OPTIONS\r\n"
                       "Access-Control-Allow-Headers: Content-Type, X-FM-Token\r\n" : "");
    if (len > 0 && (size_t)len < sizeof header && !transmit(fd, header, (size_t)len))
        transmit(fd, data, size);
}

struct request {
    char *method, *path, *origin, *token, *type;
    int length;
};

static int utf8(const char *p)
{
    while (*p) {
        unsigned c = (unsigned char)*p++;
        if (c < 128) continue;
        unsigned limit, remaining;
        if (c >= 0xc2 && c <= 0xdf) { c &= 31; remaining = 1; limit = 0x80; }
        else if (c >= 0xe0 && c <= 0xef) { c &= 15; remaining = 2; limit = 0x800; }
        else if (c >= 0xf0 && c <= 0xf4) { c &= 7; remaining = 3; limit = 0x10000; }
        else return 0;
        while (remaining--) {
            unsigned d = (unsigned char)*p++;
            if ((d & 192) != 128) return 0;
            c = (c << 6) | (d & 63);
        }
        if (c < limit || c > 0x10ffff || (c >= 0xd800 && c <= 0xdfff)) return 0;
    }
    return 1;
}

static void handle(int fd, const struct request *req, char *body)
{
    if (!accept_origin(req->origin)) { respond(fd, 403, NULL, NULL); return; }
    const char *origin = req->origin;
    if (!strcmp(req->method, "OPTIONS") && !strncmp(req->path, "/api/", 5)) {
        respond(fd, 204, origin, NULL);
        return;
    }
    int get = !strcmp(req->method, "GET"), post = !strcmp(req->method, "POST");
    if (get && !strcmp(req->path, "/api/ping")) {
        respond(fd, 200, origin, "{\"ok\":true,\"version\":\"1.0\"}");
        return;
    }
    int auth = post && !strcmp(req->path, "/api/auth");
    if (!logged_in() || (!auth && !check_token(req->token))) {
        respond(fd, 401, origin, NULL);
        return;
    }
    if (!get && !post) { respond(fd, 405, origin, NULL); return; }
    if (post && req->length && (!req->type || strncasecmp(req->type, "application/json", 16) ||
        (req->type[16] && req->type[16] != ';') || !utf8(body))) {
        respond(fd, 400, origin, NULL);
        return;
    }
    if (auth) {
        char entered[257] = {0}, stored[257] = {0};
        if (fm_password(body, entered)) { respond(fd, 400, origin, NULL); return; }
        int success = !fm_nv("admin_Password", stored, sizeof stored);
        if (!*stored) success = !fm_nv("current_Password", stored, sizeof stored);
        if (!success || !*stored || !equal(entered, stored, sizeof stored)) {
            respond(fd, 401, origin, NULL);
            return;
        }
        const char *token = new_token();
        char result[100];
        if (token) snprintf(result, sizeof result, "{\"ok\":true,\"token\":\"%s\"}", token);
        respond(fd, token ? 200 : 500, origin, token ? result : NULL);
    } else if (get && !strcmp(req->path, "/api/status")) {
        char *result = NULL;
        size_t size = 0;
        FILE *out = open_memstream(&result, &size);
        if (!out) { respond(fd, 500, origin, NULL); return; }
        fm_status(out);
        int failed = ferror(out);
        failed |= fclose(out) != 0;
        respond(fd, failed ? 500 : 200, origin, failed ? NULL : result);
        free(result);
    } else if (post && (!strcmp(req->path, "/api/sync_time") || !strcmp(req->path, "/api/smsfwd_test"))) {
        if (req->length && strcmp(body, "{}")) { respond(fd, 400, origin, NULL); return; }
        int sntp = !strcmp(req->path, "/api/sync_time");
        const char *bin = sntp ? BIN "tiny-sntp" : BIN "smsd-fwd";
        const char *args[] = {bin, sntp ? NULL : "--test", NULL};
        char result[2048] = "";
        int ok = !fm_exec(bin, args, result, sizeof result);
        respond(fd, ok ? 200 : 502, origin, *result == '{' ? result : NULL);
    } else if (post && !strncmp(req->path, "/api/", 5)) {
        respond(fd, fm_configure(req->path + 5, body), origin, NULL);
    } else {
        respond(fd, 404, origin, NULL);
    }
}

static int parse_header(char *text, struct request *req)
{
    char *line = strstr(text, "\r\n");
    if (!line) return -1;
    *line = 0;
    req->method = text;
    req->path = strchr(text, ' ');
    if (!req->path) return -1;
    *req->path++ = 0;
    char *version = strchr(req->path, ' ');
    if (!version || (strcmp(version, " HTTP/1.1") && strcmp(version, " HTTP/1.0"))) return -1;
    *version = 0;
    req->length = -1;
    int hosts = 0;
    for (char *p = line + 2; *p; p = line + 2) {
        line = strstr(p, "\r\n");
        if (!line) return -1;
        if (line == p) break;
        *line = 0;
        char *colon = strchr(p, ':');
        if (!colon) return -1;
        *colon++ = 0;
        if (!*p || strspn(p, "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-") != strlen(p)) return -1;
        colon += strspn(colon, " \t");
        char **target = NULL;
        if (!strcasecmp(p, "Host")) { if (++hosts > 1 || !*colon) return -1; }
        else if (!strcasecmp(p, "Origin")) target = &req->origin;
        else if (!strcasecmp(p, "X-FM-Token")) target = &req->token;
        else if (!strcasecmp(p, "Content-Type")) target = &req->type;
        else if (!strcasecmp(p, "Transfer-Encoding")) return -1;
        else if (!strcasecmp(p, "Content-Length")) {
            if (req->length >= 0) return -1;
            req->length = fm_number(colon, 0, REQUEST_LIMIT);
            if (req->length < 0) return -1;
        }
        if (target) {
            if (*target) return -1;
            *target = colon;
        }
    }
    if (!strcmp(version + 1, "HTTP/1.1") && !hosts) return -1;
    if (req->length < 0) req->length = 0;
    return 0;
}

struct client {
    char *input;
    size_t used, body;
    long deadline;
    struct request req;
};

static int receive(int fd, struct client *c)
{
    ssize_t got = recv(fd, c->input + c->used, REQUEST_LIMIT - c->used, 0);
    if (got <= 0) return -1;
    if (memchr(c->input + c->used, 0, (size_t)got)) return -1;
    c->used += (size_t)got;
    c->input[c->used] = 0;
    if (!c->body) {
        char *marker = strstr(c->input, "\r\n\r\n");
        if (marker) c->body = (size_t)(marker - c->input) + 4;
        if (c->body > HEADER_LIMIT || (!c->body && c->used >= HEADER_LIMIT)) {
            respond(fd, 413, NULL, NULL);
            return -1;
        }
        if (!c->body) return 0;
        if (parse_header(c->input, &c->req)) {
            respond(fd, 400, NULL, NULL);
            return -1;
        }
    }
    size_t end = c->body + (size_t)c->req.length;
    if (end > REQUEST_LIMIT) { respond(fd, 413, NULL, NULL); return -1; }
    if (c->used < end) return 0;
    c->input[end] = 0;
    handle(fd, &c->req, c->input + c->body);
    return -1;
}

static int redial_request(const char *action)
{
    int fd = socket(AF_INET, SOCK_STREAM, 0);
    if (fd < 0) return 1;
    struct timeval timeout = {5, 0};
    setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof timeout);
    setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof timeout);
    struct sockaddr_in addr = {.sin_family = AF_INET, .sin_port = htons(80)};
    inet_pton(AF_INET, lan, &addr.sin_addr);
    char form[96], request[512], response[2048];
    snprintf(form, sizeof form, "isTest=false&goformId=%s", action);
    int len = snprintf(request, sizeof request,
        "POST /goform/goform_set_cmd_process HTTP/1.0\r\nHost: %s\r\nReferer: http://%s/index.html\r\n"
        "Content-Type: application/x-www-form-urlencoded\r\nContent-Length: %zu\r\n\r\n%s",
        lan, lan, strlen(form), form);
    size_t used = 0;
    if (!connect(fd, (struct sockaddr *)&addr, sizeof addr) && !transmit(fd, request, (size_t)len)) {
        ssize_t got;
        while (used < sizeof response - 1 && (got = recv(fd, response + used, sizeof response - used - 1, 0)) > 0)
            used += (size_t)got;
    }
    close(fd);
    response[used] = 0;
    char *body = strstr(response, "\r\n\r\n");
    if (!body || strncmp(response, "HTTP/1.", 7) || strncmp(response + 8, " 200 ", 5)) return 1;
    char *result = strstr(body, "\"result\"");
    if (!result || !(result = strchr(result, ':'))) return 1;
    result += 1 + strspn(result + 1, " \t\r\n");
    return strncmp(result, "\"success\"", 9) != 0;
}

int main(int argc, char **argv)
{
    if (argc == 3 && !strcmp(argv[1], "--launch")) {
        static const struct { const char *name, *launcher, *binary; } services[] = {
            {"fm-ctld", SCRIPTS "fm-ctld.launch", BIN "fm-ctld"},
            {"netwatch", SCRIPTS "netwatch.launch", SCRIPTS "netwatch.sh"},
            {"smsd-fwd", SCRIPTS "smsd-fwd.launch", BIN "smsd-fwd"},
            {"dropbear", SCRIPTS "dropbear.launch", BIN "dropbearmulti"},
            {"microsocks", SCRIPTS "microsocks.launch", BIN "microsocks"},
        };
        if (setsid() < 0 && getsid(0) != getpid()) return 1;
        for (size_t i = 0; i < sizeof services / sizeof *services; i++) {
            if (strcmp(argv[2], services[i].name)) continue;
            char *const args[] = {(char *)services[i].launcher, (char *)services[i].binary, NULL};
            execv(services[i].launcher, args);
            return 1;
        }
        return 2;
    }
    if (fm_lan(lan)) return 1;
    if (argc == 3 && !strcmp(argv[1], "--redial") && (!strcmp(argv[2], "1") || !strcmp(argv[2], "2"))) {
        int disconnected = redial_request("DISCONNECT_NETWORK");
        sleep(argv[2][0] == '1' ? 3 : 8);
        int connected = redial_request("CONNECT_NETWORK");
        return disconnected || connected;
    }
    if (argc != 1) return 2;
    if (fm_nv("LocalDomain", domain, sizeof domain) || !fm_host(domain)) domain[0] = 0;
    signal(SIGTERM, terminated);
    signal(SIGINT, terminated);
    int listener = socket(AF_INET, SOCK_STREAM | SOCK_CLOEXEC, 0);
    if (listener < 0) return 1;
    int yes = 1;
    setsockopt(listener, SOL_SOCKET, SO_REUSEADDR, &yes, sizeof yes);
    struct sockaddr_in addr = {.sin_family = AF_INET, .sin_port = htons(8088)};
    inet_pton(AF_INET, lan, &addr.sin_addr);
    if (bind(listener, (struct sockaddr *)&addr, sizeof addr) || listen(listener, CLIENTS)) return 1;
    struct pollfd fd[CLIENTS + 1] = {{listener, POLLIN, 0}};
    struct client clients[CLIENTS] = {{0}};
    for (int i = 1; i <= CLIENTS; i++) fd[i] = (struct pollfd){-1, POLLIN, 0};
    long checked_at = -1;
    while (!stop) {
        if (poll(fd, CLIENTS + 1, 500) < 0) { if (errno == EINTR) continue; break; }
        long now = fm_now();
        if (now != checked_at) {
            checked_at = now;
            for (size_t i = 0; i < sizeof tokens / sizeof *tokens; i++) {
                if (tokens[i].until > now) { logged_in(); break; }
            }
        }
        for (int i = 1; i <= CLIENTS; i++) {
            if (fd[i].fd < 0) continue;
            struct client *client = &clients[i - 1];
            if (now < client->deadline &&
                ((fd[i].revents & POLLIN) ? !receive(fd[i].fd, client) : !fd[i].revents)) continue;
            close(fd[i].fd);
            fd[i].fd = -1;
            free(client->input);
            *client = (struct client){0};
        }
        if (fd[0].revents & POLLIN) {
            int peer = accept(listener, NULL, NULL);
            if (peer < 0) continue;
            fcntl(peer, F_SETFD, FD_CLOEXEC);
            struct timeval timeout = {1, 0};
            setsockopt(peer, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof timeout);
            int i = 1;
            while (i <= CLIENTS && fd[i].fd >= 0) i++;
            if (i <= CLIENTS) {
                struct client *client = &clients[i - 1];
                client->input = malloc(REQUEST_LIMIT + 1);
                if (client->input) {
                    fd[i].fd = peer;
                    client->deadline = now + 5;
                    continue;
                }
            }
            close(peer);
        }
    }
    return 0;
}
