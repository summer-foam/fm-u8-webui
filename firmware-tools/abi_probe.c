#include <errno.h>
#include <netdb.h>
#include <stdio.h>
#include <string.h>
#include <sys/stat.h>
#include <sys/time.h>
#include <sys/wait.h>
#include <time.h>
#include <unistd.h>

static int check(const char *name, int success)
{
    if (success) {
        printf("PASS %s\n", name);
        return 0;
    }
    fprintf(stderr, "FAIL %s: errno=%d\n", name, errno);
    return 1;
}

int main(int argc, char **argv)
{
    if (argc == 2 && strcmp(argv[1], "--exec-child") == 0)
        return 42;

    int failed = 0;
    struct timespec before, after, delay = {0, 1000000};
    struct timeval tv;
    struct stat st;
    failed |= check("clock_gettime realtime", clock_gettime(CLOCK_REALTIME, &after) == 0);
    failed |= check("clock_gettime monotonic", clock_gettime(CLOCK_MONOTONIC, &before) == 0);
    failed |= check("gettimeofday", gettimeofday(&tv, NULL) == 0);
    failed |= check("nanosleep", nanosleep(&delay, NULL) == 0);
    if (!failed)
        failed |= check("monotonic progresses", clock_gettime(CLOCK_MONOTONIC, &after) == 0 &&
                       (after.tv_sec > before.tv_sec ||
                        (after.tv_sec == before.tv_sec && after.tv_nsec > before.tv_nsec)));
    int fd = socket(AF_INET, SOCK_DGRAM, 0);
    failed |= check("socket", fd >= 0);
    if (fd >= 0)
        close(fd);

    struct addrinfo hints = {0}, *result;
    hints.ai_family = AF_INET;
    hints.ai_socktype = SOCK_DGRAM;
    int resolved = getaddrinfo("localhost", "123", &hints, &result) == 0;
    failed |= check("getaddrinfo localhost", resolved);
    if (resolved)
        freeaddrinfo(result);
    failed |= check("stat", stat(argv[0], &st) == 0 && S_ISREG(st.st_mode));

    volatile double numerator = 9.0, denominator = 4.0;
    volatile float left = 1.25f, right = 2.0f;
    failed |= check("soft float", numerator / denominator == 2.25 && left * right == 2.5f);

    fflush(NULL);
    pid_t child = fork();
    if (child == 0) {
        char *args[] = {argv[0], "--exec-child", NULL};
        execv(argv[0], args);
        _exit(127);
    }
    failed |= check("fork", child > 0);
    int status;
    failed |= check("execv", child > 0 && waitpid(child, &status, 0) == child &&
                    WIFEXITED(status) && WEXITSTATUS(status) == 42);
    if (!failed)
        puts("ABI_PROBE_OK");
    return failed;
}
