"""Apply FM-U8 source adjustments to the checksum-verified upstream releases."""
from pathlib import Path
import tarfile


def rewrite(archive, filename, replacements):
    with tarfile.open(archive) as source:
        text = source.extractfile(filename).read().decode()
    for old, new in replacements:
        if text.count(old) != 1:
            raise SystemExit(f'Upstream source differs from expected revision in {filename}')
        text = text.replace(old, new, 1)
    target = Path(filename)
    if target.read_text() != text:
        target.write_text(text)


rewrite('dropbear-2025.89.tar.bz2', 'dropbear-2025.89/src/cli-kex.c', [
    ('\thomedir = getenv("HOME");', '''\tconst char *pinned_hosts = getenv("FM_SSH_KNOWN_HOSTS");
\tif (pinned_hosts) {
\t\t*readonly = 1;
\t\treturn fopen(pinned_hosts, "r");
\t}
\thomedir = getenv("HOME");'''),
])

rewrite('microsocks-1.0.5.tar.gz', 'microsocks-1.0.5/sockssrv.c', [
    ('\t\tcurr->client = c;', '''\t\tcollect(threads);
\t\t/* Keep concurrent relay memory bounded on the FM-U8. */
\t\tif (sblist_getsize(threads) >= 8) {
\t\t\tclose(c.fd);
\t\t\tfree(curr);
\t\t\tcontinue;
\t\t}
\t\tcurr->client = c;'''),
    ('''\t\tif(pthread_create(&curr->pt, a, clientthread, curr) != 0)
\t\t\tdolog("pthread_create failed. OOM?\\n");''',
     '''\t\tif(pthread_create(&curr->pt, a, clientthread, curr) != 0) {
\t\t\tdolog("pthread_create failed. OOM?\\n");
\t\t\tsblist_delete(threads, sblist_getsize(threads) - 1);
\t\t\tclose(c.fd);
\t\t\tfree(curr);
\t\t}'''),
])
