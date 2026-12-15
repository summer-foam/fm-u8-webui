"""Build the FM-U8 archive without modifying the frontend source tree."""

from datetime import datetime, timezone
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile


ROOT = Path(__file__).resolve().parent
DIRS = ('web/', 'web/css/', 'web/js/', 'web/pic/')
FILES = ('web/index.html', 'web/mobile.html', 'web/css/app.css', 'web/js/api.js', 'web/js/app.js', 'web/pic/login-bg.jpg')
LIMIT = 350_000


def pack():
    source_files = {item.relative_to(ROOT).as_posix() for item in (ROOT / 'web').rglob('*') if item.is_file()}
    if source_files != set(FILES):
        raise ValueError(f'Unexpected frontend file inventory: {sorted(source_files)}')

    build_time = datetime.now(timezone.utc).strftime('%Y-%m-%d %H:%M UTC')
    output = ROOT / 'web.zip'
    temporary = output.with_suffix('.zip.tmp')
    try:
        with ZipFile(temporary, 'w', ZIP_DEFLATED, compresslevel=9) as archive:
            for directory in DIRS:
                archive.writestr(directory, b'', compress_type=0)
            for entry in FILES:
                data = (ROOT / entry).read_bytes()
                if entry == 'web/js/app.js':
                    token = b'__BUILD_TIME__'
                    if data.count(token) != 1:
                        raise ValueError('Expected exactly one build timestamp placeholder')
                    data = data.replace(token, build_time.encode('ascii'))
                compress = 0 if entry.endswith('.jpg') else ZIP_DEFLATED
                archive.writestr(entry, data, compress_type=compress)

        size = temporary.stat().st_size
        if size >= LIMIT:
            raise ValueError(f'Archive is {size} bytes and must be smaller than {LIMIT} bytes')
        with ZipFile(temporary) as archive:
            if archive.testzip() is not None or archive.namelist() != [*DIRS, *FILES]:
                raise ValueError('Archive failed path or CRC validation')
        temporary.replace(output)
        print(f'{output} ({size} bytes, {build_time})')
    finally:
        temporary.unlink(missing_ok=True)


if __name__ == '__main__':
    pack()
