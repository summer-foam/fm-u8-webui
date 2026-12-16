#include <arpa/inet.h>
#include <fcntl.h>
#include <linux/rtc.h>
#include <netdb.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <sys/time.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

static uint32_t ntp_word(const unsigned char *p)
{
    return (uint32_t)p[0] << 24 | (uint32_t)p[1] << 16 | (uint32_t)p[2] << 8 | p[3];
}

static int query(int fd, struct timeval *time)
{
    unsigned char request[48] = {0x23}, reply[49];
    int random = open("/dev/urandom", O_RDONLY);
    if (random < 0)
        return -1;
    ssize_t bytes = read(random, request + 40, 8);
    close(random);
    if (bytes != 8)
        return -1;
    struct timeval timeout = {0, 750000};
    if (setsockopt(fd, SOL_SOCKET, SO_RCVTIMEO, &timeout, sizeof timeout))
        return -1;
    int valid = 0;
    for (int attempt = 0; attempt < 4; attempt++) {
        if (send(fd, request, sizeof request, 0) != sizeof request)
            break;
        if (recv(fd, reply, sizeof reply, 0) >= 48 && (reply[0] >> 6) != 3 &&
            ((reply[0] >> 3) & 7) == 4 && (reply[0] & 7) == 4 &&
            reply[1] > 0 && reply[1] <= 15 && !memcmp(reply + 24, request + 40, 8)) {
            valid = 1;
            break;
        }
    }
    if (!valid)
        return -1;

    uint32_t stamp = ntp_word(reply + 40);
    uint32_t fraction = ntp_word(reply + 44);
    if (!stamp && !fraction)
        return -1;
    uint32_t unix_sec = stamp - UINT32_C(2208988800);
    if (unix_sec < UINT32_C(1735689600) || unix_sec > INT32_MAX)
        return -1;
    time->tv_sec = unix_sec;
    time->tv_usec = ((uint64_t)fraction * 1000000) >> 32;
    return 0;
}

static int set_rtc(time_t seconds)
{
    struct tm utc;
    if (!gmtime_r(&seconds, &utc))
        return 0;
    struct rtc_time rtc = {
        .tm_sec = utc.tm_sec, .tm_min = utc.tm_min, .tm_hour = utc.tm_hour,
        .tm_mday = utc.tm_mday, .tm_mon = utc.tm_mon, .tm_year = utc.tm_year,
        .tm_wday = utc.tm_wday, .tm_yday = utc.tm_yday, .tm_isdst = 0,
    };
    int fd = open("/dev/rtc0", O_RDONLY);
    if (fd < 0)
        return 0;
    int ok = ioctl(fd, RTC_SET_TIME, &rtc) == 0;
    close(fd);
    return ok;
}

static int sync_from(const char *server, int update_rtc)
{
    alarm(3);
    struct addrinfo hints = {.ai_family = AF_INET, .ai_socktype = SOCK_DGRAM}, *addresses;
    char host[254];
    size_t length = strcspn(server, ":");
    if (!length || length >= sizeof host)
        return 1;
    memcpy(host, server, length);
    host[length] = 0;
    const char *port = "123";
    if (server[length]) {
        port = server + length + 1;
        if (!*port || strlen(port) > 5 || strspn(port, "0123456789") != strlen(port) ||
            strtoul(port, NULL, 10) < 1 || strtoul(port, NULL, 10) > 65535)
            return 1;
    }
    if (getaddrinfo(host, port, &hints, &addresses))
        return 1;
    for (struct addrinfo *p = addresses; p; p = p->ai_next) {
        int fd = socket(p->ai_family, p->ai_socktype, p->ai_protocol);
        if (fd < 0)
            continue;
        struct timeval time;
        int ok = connect(fd, p->ai_addr, p->ai_addrlen) == 0 && query(fd, &time) == 0;
        close(fd);
        if (!ok)
            continue;
        alarm(0);
        freeaddrinfo(addresses);
        if (settimeofday(&time, NULL))
            return 1;
        printf("{\"ok\":true,\"unix_sec\":%ld,\"rtc_synced\":%s}\n",
               (long)time.tv_sec, update_rtc && set_rtc(time.tv_sec) ? "true" : "false");
        return 0;
    }
    freeaddrinfo(addresses);
    return 1;
}

int main(int argc, char **argv)
{
    const char *defaults[] = {"ntp.aliyun.com", "ntp.tencent.com", "cn.pool.ntp.org", "120.25.115.20", NULL};
    int update_rtc = !(argc > 1 && !strcmp(argv[1], "--no-rtc"));
    int first = update_rtc ? 1 : 2;
    for (int i = 0; ; i++) {
        const char *server = argc > first ? argv[i + first] : defaults[i];
        if (!server)
            break;
        pid_t child = fork();
        if (child == 0) {
            int rc = sync_from(server, update_rtc);
            fflush(stdout);
            _exit(rc);
        }
        int status;
        if (child > 0 && waitpid(child, &status, 0) == child && WIFEXITED(status) && !WEXITSTATUS(status))
            return 0;
    }
    puts("{\"ok\":false,\"error\":\"no_usable_ntp_response\"}");
    return 1;
}
