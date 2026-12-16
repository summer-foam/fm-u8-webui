#ifndef FM_COMMON_H
#define FM_COMMON_H

#include <stddef.h>
#include <stdio.h>
#include <time.h>

#define CUSTOM "/mnt/userdata/custom"
#define ETC CUSTOM "/etc/"
#define BIN "/usr/local/bin/"
#define SCRIPTS CUSTOM "/scripts/"

int fm_exec(const char *path, const char *const args[], char *out, size_t cap);
int fm_nv(const char *key, char *out, size_t cap);
int fm_read(const char *path, char *out, size_t cap);
int fm_write(const char *path, const char *value);
int fm_value(const char *text, const char *key, char *out, size_t cap);
int fm_host(const char *name);
int fm_lan(char out[16]);
int fm_number(const char *text, int min, int max);
void fm_json(FILE *out, const char *value);
long fm_now(void);

#endif
