#ifndef SMS_HTTP_H
#define SMS_HTTP_H

struct delivery { int status, elapsed_ms; const char *error; };
struct delivery sms_post(const char *url, const char *extra, const char *payload, int insecure);

#endif
