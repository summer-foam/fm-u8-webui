#ifndef FM_CONFIG_H
#define FM_CONFIG_H

#include <stdio.h>

int fm_password(char *json, char out[257]);
int fm_configure(const char *section, char *json);
void fm_status(FILE *out);

#endif
