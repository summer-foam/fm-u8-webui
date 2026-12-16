CROSS_COMPILE ?= arm-linux-
CC = $(CROSS_COMPILE)gcc
override CFLAGS += -std=c99 -D_POSIX_C_SOURCE=200809L -D_DEFAULT_SOURCE -march=armv5te -mfloat-abi=soft -Os -ffunction-sections -fdata-sections -Wall -Wextra -Werror
override LDFLAGS += -static -Wl,--gc-sections -s

DEPS ?= $(HOME)/.cache/fm-firmware/sources
SQLITE = $(DEPS)/sqlite-amalgamation-3500400
MBEDTLS = $(DEPS)/mbedtls-2.28.10
SQLITE_FLAGS = -DSQLITE_THREADSAFE=0 -DSQLITE_OMIT_LOAD_EXTENSION -DSQLITE_OMIT_DEPRECATED \
	-DSQLITE_OMIT_SHARED_CACHE -DSQLITE_OMIT_PROGRESS_CALLBACK -DSQLITE_OMIT_UTF16 \
	-DSQLITE_OMIT_EXPLAIN -DSQLITE_OMIT_AUTHORIZATION -DSQLITE_OMIT_DECLTYPE \
	-DSQLITE_DEFAULT_CACHE_SIZE=-32 -DSQLITE_DEFAULT_MEMSTATUS=0 -DSQLITE_TEMP_STORE=3

.PHONY: probe tools
probe: out/abi_probe
tools: out/tiny-sntp out/fm-ctld out/smsd-fwd

out/abi_probe: abi_probe.c Makefile | out
	$(CC) $(CFLAGS) $< $(LDFLAGS) -o $@

out/tiny-sntp: tiny-sntp.c Makefile | out
	$(CC) $(CFLAGS) $< $(LDFLAGS) -o $@

out/fm-ctld: fm-ctld.c fm_config.c fm_config.h fm_common.c fm_common.h Makefile | out
	$(CC) $(CFLAGS) fm-ctld.c fm_config.c fm_common.c $(LDFLAGS) -o $@

out/roots.h: make-roots.py | out
	python3 $< > $@.new && mv $@.new $@

out/sqlite3.o: $(SQLITE)/sqlite3.c Makefile | out
	$(CC) $(filter-out -Werror -Wall -Wextra,$(CFLAGS)) $(SQLITE_FLAGS) -c $< -o $@

out/smsd-fwd: smsd-fwd.c sms_http.c sms_http.h fm_common.c fm_common.h out/roots.h out/sqlite3.o $(MBEDTLS)/library/libmbedtls.a Makefile | out
	$(CC) $(CFLAGS) -Iout -I$(SQLITE) -I$(MBEDTLS)/include smsd-fwd.c sms_http.c fm_common.c \
		out/sqlite3.o $(MBEDTLS)/library/libmbedtls.a $(MBEDTLS)/library/libmbedx509.a \
		$(MBEDTLS)/library/libmbedcrypto.a $(LDFLAGS) -o $@

out:
	mkdir -p $@
