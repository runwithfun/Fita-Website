#!/usr/bin/python3 -I
"""Forced SSH command for the unprivileged fita-publish account.

Install a root-owned copy under /usr/local/libexec. Only published/ is
writable. Caddy follows /srv/fita-en/current -> published/current.
"""
import fcntl
import io
import os
from pathlib import Path
import re
import shutil
import signal
import sys
import tarfile
import tempfile

ROOT = Path('/srv/fita-en/published')
LIMIT = 32 * 1024 * 1024
PAGES = ('index', 'privacy', 'consent', 'terms', 'delete-account', 'delete-data')
RELEASE = re.compile(r'[0-9a-f]{40}-[a-z0-9_]{8}')


def unpack(stream, target):
    raw = stream.read(LIMIT + 1)
    if len(raw) > LIMIT or not raw.endswith(bytes(1024)):
        raise ValueError('Oversized or incomplete release')
    with tarfile.open(fileobj=io.BytesIO(raw), mode='r:') as archive:
        for i, item in enumerate(archive):
            path = Path(item.name)
            if path == Path('.') and item.isdir():
                continue
            if (i >= 2000 or not path.parts or path.is_absolute()
                    or any(part.startswith('.') for part in path.parts)
                    or not (item.isdir() or item.isreg()) or item.issparse()):
                raise ValueError(f'Unexpected archive entry: {item.name!r}')
            if item.isdir():
                continue
            dest = target / path
            dest.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(item) as source, dest.open('xb') as out:
                shutil.copyfileobj(source, out)
    if (target / 'CNAME').exists() or 'Sitemap: https://fita.fit/sitemap.xml' not in (target / 'robots.txt').read_text():
        raise ValueError('Wrong deployment domain')
    sitemap = (target / 'sitemap.xml').read_text()
    for page in PAGES:
        html = (target / (page + '.html')).read_text()
        url = 'https://fita.fit/' + ('' if page == 'index' else page)
        if ('<html lang="en">' not in html or f'<link rel="canonical" href="{url}">' not in html
                or f'<loc>{url}</loc>' not in sitemap):
            raise ValueError(f'Invalid English page: {page}')


def publish(root, command, stream):
    match = re.fullmatch(r'publish ([0-9a-f]{40})', command)
    if not match:
        raise ValueError('Expected publish and a full commit ID')
    sha = match.group(1)
    with (root / '.lock').open('a') as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        with tempfile.TemporaryDirectory(dir=root) as tmp:
            stage = Path(tmp) / 'site'
            stage.mkdir()
            unpack(stream, stage)
            (stage / 'version.txt').write_text(sha + '\n')
            release = root / (sha + '-' + Path(tmp).name[3:])
            stage.rename(release)
            link = Path(tmp) / 'next'
            link.symlink_to(release.name)
            link.replace(root / 'current')
            print(f'Published {release.name}', flush=True)
        # Keep five previous automatic releases. Never touch manual releases.
        old = [p for p in root.iterdir() if p != release and RELEASE.fullmatch(p.name)
               and not p.is_symlink() and p.is_dir()]
        for p in sorted(old, key=lambda x: x.stat().st_mtime, reverse=True)[5:]:
            shutil.rmtree(p)


if __name__ == '__main__':
    os.umask(0o022)
    signal.alarm(120)
    publish(ROOT, os.environ.get('SSH_ORIGINAL_COMMAND', ''), sys.stdin.buffer)
