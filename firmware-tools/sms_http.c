#include "sms_http.h"
#include "fm_common.h"
#include "roots.h"

#include <errno.h>
#include <fcntl.h>
#include <mbedtls/ctr_drbg.h>
#include <mbedtls/ssl.h>
#include <mbedtls/x509_crt.h>
#include <netdb.h>
#include <stdio.h>
#include <string.h>
#include <sys/time.h>
#include <unistd.h>

struct url {
    int tls;
    char host[254], port[6];
    const char *path;
};

static int parse_url(const char *text, struct url *url)
{
    url->tls = !strncmp(text, "https://", 8);
    if (!url->tls && strncmp(text, "http://", 7)) return 0;
    text += url->tls ? 8 : 7;
    size_t len = strcspn(text, ":/");
    if (!len || len >= sizeof url->host) return 0;
    memcpy(url->host, text, len);
    url->host[len] = 0;
    if (!fm_host(url->host)) return 0;
    text += len;
    strcpy(url->port, url->tls ? "443" : "80");
    if (*text == ':') {
        len = strcspn(++text, "/");
        if (!len || len >= sizeof url->port) return 0;
        memcpy(url->port, text, len);
        url->port[len] = 0;
        if (fm_number(url->port, 1, 65535) < 0) return 0;
        text += len;
    }
    if (strspn(text, "/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._~") != strlen(text)) return 0;
    url->path = text;
    return 1;
}

static int tcp_connect(const struct url *url)
{
    struct addrinfo hints = {.ai_socktype = SOCK_STREAM, .ai_family = AF_UNSPEC}, *addresses;
    if (getaddrinfo(url->host, url->port, &hints, &addresses)) return -1;
    int fd = -1;
    for (const struct addrinfo *addr = addresses; addr; addr = addr->ai_next) {
        fd = socket(addr->ai_family, addr->ai_socktype, addr->ai_protocol);
        if (fd < 0) continue;
        struct timeval timeout = {4, 0};
        setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof timeout);
        setsockopt(fd, SOL_SOCKET, SO_SNDTIMEO, &timeout, sizeof timeout);
        if (!connect(fd, addr->ai_addr, addr->ai_addrlen)) break;
        close(fd);
        fd = -1;
    }
    freeaddrinfo(addresses);
    return fd;
}

static int random_bytes(void *unused, unsigned char *out, size_t len)
{
    (void)unused;
    int fd = open("/dev/urandom", O_RDONLY);
    if (fd < 0) return -1;
    while (len) {
        ssize_t got = read(fd, out, len);
        if (got < 0 && errno == EINTR) continue;
        if (got <= 0) break;
        out += got;
        len -= (size_t)got;
    }
    close(fd);
    return len ? -1 : 0;
}

static int net_send(void *context, const unsigned char *data, size_t len)
{
    return (int)send(*(int *)context, data, len, MSG_NOSIGNAL);
}

static int net_recv(void *context, unsigned char *data, size_t len)
{
    return (int)recv(*(int *)context, data, len, 0);
}

static int write_payload(int fd, mbedtls_ssl_context *ssl, const char *text)
{
    size_t len = strlen(text);
    while (len) {
        size_t chunk = len > 4096 ? 4096 : len;
        int sent = ssl ? mbedtls_ssl_write(ssl, (const unsigned char *)text, chunk) :
            net_send(&fd, (const unsigned char *)text, chunk);
        if (sent <= 0) return -1;
        text += sent;
        len -= (size_t)sent;
    }
    return 0;
}

static struct delivery exchange(int fd, mbedtls_ssl_context *ssl, const char *header, const char *payload)
{
    if (write_payload(fd, ssl, header) || write_payload(fd, ssl, payload))
        return (struct delivery){0, 0, "write_failed"};
    unsigned char buf[128];
    size_t used = 0;
    while (used < sizeof buf - 1) {
        int got = ssl ? mbedtls_ssl_read(ssl, buf + used, sizeof buf - used - 1) :
            net_recv(&fd, buf + used, sizeof buf - used - 1);
        if (got <= 0) break;
        used += (size_t)got;
        if (memchr(buf, '\n', used)) break;
    }
    buf[used] = 0;
    int status;
    if (sscanf((char *)buf, "HTTP/1.%*1[01] %d", &status) != 1 || status < 100 || status > 599)
        return (struct delivery){0, 0, "bad_http_response"};
    return (struct delivery){status, 0, status >= 200 && status < 300 ? "" : "http_error"};
}

static struct delivery tls_exchange(int fd, const struct url *url, int insecure,
                                    const char *header, const char *payload)
{
    mbedtls_ssl_context ssl;
    mbedtls_ssl_config config;
    mbedtls_ctr_drbg_context rng;
    mbedtls_x509_crt ca;
    mbedtls_ssl_init(&ssl);
    mbedtls_ssl_config_init(&config);
    mbedtls_ctr_drbg_init(&rng);
    mbedtls_x509_crt_init(&ca);
    struct delivery result = {0, 0, "tls_setup_failed"};

    if (mbedtls_ssl_config_defaults(&config, MBEDTLS_SSL_IS_CLIENT, MBEDTLS_SSL_TRANSPORT_STREAM,
                                    MBEDTLS_SSL_PRESET_DEFAULT) ||
        mbedtls_ctr_drbg_seed(&rng, random_bytes, NULL, NULL, 0)) goto done;
    if (!insecure) {
        result.error = "tls_ca_load_failed";
        for (size_t i = 0; i < sizeof roots / sizeof *roots; i++)
            if (mbedtls_x509_crt_parse_der_nocopy(&ca, roots[i].data, roots[i].len)) goto done;
        mbedtls_ssl_conf_ca_chain(&config, &ca, NULL);
    }
    result.error = "tls_setup_failed";
    mbedtls_ssl_conf_authmode(&config, insecure ? MBEDTLS_SSL_VERIFY_NONE : MBEDTLS_SSL_VERIFY_REQUIRED);
    mbedtls_ssl_conf_rng(&config, mbedtls_ctr_drbg_random, &rng);
    if (mbedtls_ssl_setup(&ssl, &config) || mbedtls_ssl_set_hostname(&ssl, url->host)) goto done;
    mbedtls_ssl_set_bio(&ssl, &fd, net_send, net_recv, NULL);
    if (mbedtls_ssl_handshake(&ssl)) {
        result.error = mbedtls_ssl_get_verify_result(&ssl) ? "tls_verify_failed" : "tls_handshake_failed";
        goto done;
    }
    result = exchange(fd, &ssl, header, payload);
done:
    mbedtls_ssl_free(&ssl);
    mbedtls_ssl_config_free(&config);
    mbedtls_x509_crt_free(&ca);
    mbedtls_ctr_drbg_free(&rng);
    return result;
}

struct delivery sms_post(const char *base, const char *extra, const char *payload, int insecure)
{
    struct timespec start = {0}, end = {0};
    clock_gettime(CLOCK_MONOTONIC, &start);
    struct url url;
    if (!parse_url(base, &url) || strspn(extra, "/abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-._:") != strlen(extra))
        return (struct delivery){0, 0, "invalid_endpoint"};
    char header[1024];
    size_t len = strlen(url.path);
    while (len && url.path[len - 1] == '/') len--;
    int count = snprintf(header, sizeof header,
                         "POST %.*s%s HTTP/1.1\r\nHost: %s:%s\r\nConnection: close\r\n"
                         "Content-Type: application/json\r\nContent-Length: %zu\r\n\r\n",
                         (int)len, url.path, extra, url.host, url.port, strlen(payload));
    if (count < 0 || (size_t)count >= sizeof header) return (struct delivery){0, 0, "invalid_endpoint"};
    int fd = tcp_connect(&url);
    struct delivery result = {0, 0, "connect_failed"};
    if (fd >= 0) {
        result = url.tls ? tls_exchange(fd, &url, insecure, header, payload) : exchange(fd, NULL, header, payload);
        close(fd);
    }
    clock_gettime(CLOCK_MONOTONIC, &end);
    result.elapsed_ms = (int)((end.tv_sec - start.tv_sec) * 1000 + (end.tv_nsec - start.tv_nsec) / 1000000);
    return result;
}
