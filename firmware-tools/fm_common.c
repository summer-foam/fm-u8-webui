#include "fm_common.h"

#include <arpa/inet.h>
#include <errno.h>
#include <fcntl.h>
#include <stdlib.h>
#include <string.h>
#include <sys/wait.h>
#include <unistd.h>

int fm_exec(const char *path, const char *const args[], char *out, size_t cap)
{
    int pipefd[2];
    if (pipe(pipefd))
        return -1;
    pid_t child = fork();
    if (child == 0) {
        close(pipefd[0]);
        if (dup2(pipefd[1], STDOUT_FILENO) < 0)
            _exit(127);
        close(pipefd[1]);
        int quiet = open("/dev/null", O_WRONLY);
        if (quiet >= 0) {
            dup2(quiet, STDERR_FILENO);
            close(quiet);
        }
        execv(path, (char *const *)args);
        _exit(127);
    }
    close(pipefd[1]);
    if (child < 0) {
        close(pipefd[0]);
        return -1;
    }
    char chunk[256];
    size_t used = 0;
    for (;;) {
        ssize_t received = read(pipefd[0], chunk, sizeof chunk);
        if (received < 0 && errno == EINTR)
            continue;
        if (received <= 0)
            break;
        if (cap) {
            size_t count = (size_t)received < cap - 1 - used ? (size_t)received : cap - 1 - used;
            memcpy(out + used, chunk, count);
            used += count;
        }
    }
    close(pipefd[0]);
    if (cap) {
        while (used && (out[used - 1] == '\r' || out[used - 1] == '\n'))
            used--;
        out[used] = 0;
    }
    int status;
    pid_t waited;
    do { waited = waitpid(child, &status, 0); } while (waited < 0 && errno == EINTR);
    return waited == child && WIFEXITED(status) && WEXITSTATUS(status) == 0 ? 0 : -1;
}

int fm_nv(const char *key, char *out, size_t cap)
{
    const char *args[] = {"nv", "get", key, NULL};
    out[0] = 0;
    return fm_exec("/bin/nv", args, out, cap);
}

int fm_read(const char *path, char *out, size_t cap)
{
    out[0] = 0;
    FILE *file = fopen(path, "r");
    if (!file)
        return -1;
    size_t len = fread(out, 1, cap - 1, file);
    int bad = ferror(file) || (len == cap - 1 && fgetc(file) != EOF);
    fclose(file);
    if (bad) {
        out[0] = 0;
        return -1;
    }
    out[len] = 0;
    return 0;
}

int fm_write(const char *path, const char *value)
{
    char temp[128];
    if (snprintf(temp, sizeof temp, "%s.XXXXXX", path) >= (int)sizeof temp)
        return -1;
    int fd = mkstemp(temp);
    if (fd < 0)
        return -1;
    FILE *file = fdopen(fd, "w");
    int bad = !file;
    if (file) {
        bad = fputs(value, file) == EOF || fflush(file) || (strncmp(path, "/tmp/", 5) && fsync(fd));
        bad |= fclose(file) != 0;
    } else {
        close(fd);
    }
    if (!bad && !rename(temp, path))
        return 0;
    unlink(temp);
    return -1;
}

int fm_value(const char *text, const char *key, char *out, size_t cap)
{
    size_t keylen = strlen(key);
    out[0] = 0;
    while (*text) {
        size_t len = strcspn(text, "\n");
        if (len > keylen && text[keylen] == '=' && !strncmp(text, key, keylen)) {
            size_t n = len - keylen - 1;
            if (n >= cap)
                return -1;
            memcpy(out, text + keylen + 1, n);
            out[n] = 0;
            return 0;
        }
        text += len;
        if (*text)
            text++;
    }
    return -1;
}

int fm_host(const char *name)
{
    size_t len = 0;
    if (!*name || strlen(name) > 253)
        return 0;
    for (const char *p = name; ; p++) {
        int c = *p;
        if (c == '.' || !c) {
            if (!len || p[-1] == '-')
                return 0;
            if (!c)
                return 1;
            len = 0;
        } else if (++len > 63 || !((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') ||
                                  (c >= '0' && c <= '9') || (c == '-' && len > 1))) {
            return 0;
        }
    }
}

int fm_lan(char out[16])
{
    struct in_addr ip;
    if (fm_nv("lan_ipaddr", out, 16) || !*out)
        strcpy(out, "192.168.0.1");
    if (inet_pton(AF_INET, out, &ip) != 1)
        return -1;
    unsigned long host = ntohl(ip.s_addr);
    return host && host < 0xe0000000UL ? 0 : -1;
}

int fm_number(const char *text, int min, int max)
{
    if (!*text || strspn(text, "0123456789") != strlen(text) ||
        (*text == '0' && text[1]))
        return -1;
    long value = strtol(text, NULL, 10);
    return value >= min && value <= max ? (int)value : -1;
}

void fm_json(FILE *out, const char *value)
{
    fputc('"', out);
    for (; *value; value++) {
        unsigned char c = (unsigned char)*value;
        if (c < 32)
            fprintf(out, "\\u%04x", (unsigned)c);
        else {
            if (c == '"' || c == '\\')
                fputc('\\', out);
            fputc(c, out);
        }
    }
    fputc('"', out);
}

long fm_now(void)
{
    struct timespec now;
    return clock_gettime(CLOCK_MONOTONIC, &now) == 0 ? now.tv_sec : -1;
}
