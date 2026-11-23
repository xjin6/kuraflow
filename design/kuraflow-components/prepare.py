"""Verify the approved brand archive, or explicitly extract it to an empty directory.

Usage:
    python3 prepare.py verify
    python3 prepare.py extract --output /path/to/an/empty-directory

This outer script reads the ZIP directly and never unpacks files by default.
The archive also contains its original preview-rebuilding prepare.py.
"""
from pathlib import Path, PurePosixPath
from zipfile import ZipFile
import argparse
import hashlib
import json
import stat


def verify_archive(archive):
    with ZipFile(archive) as z:
        names=z.namelist()
        if len(names)!=len(set(names)):
            raise ValueError('Duplicate archive entries')
        for info in z.infolist():
            path=PurePosixPath(info.filename)
            if path.is_absolute() or '..' in path.parts or '\\' in info.filename:
                raise ValueError(f'Unsafe archive path: {info.filename}')
            if stat.S_ISLNK(info.external_attr >> 16):
                raise ValueError(f'Symlink archive entry: {info.filename}')
        bad=z.testzip()
        if bad:
            raise ValueError(f'Archive CRC error: {bad}')
        manifest=json.loads(z.read('manifest.json'))
        if manifest['names']!={'kanji':'倉流','latin':'KuraFlow','kana':'クラフロ'}:
            raise ValueError('Unexpected brand names')
        if len(manifest['assets'])!=48:
            raise ValueError('The archive must contain all 48 approved assets')
        for asset in manifest['assets']:
            value=hashlib.sha256(z.read(asset['file'])).hexdigest()
            if value!=asset['sha256']:
                raise ValueError(f'Asset checksum mismatch: {asset["file"]}')
        for path in ['prepare.py','source/brand-master.py','source/palette-manifest.json']:
            if path not in names:
                raise ValueError(f'Missing program dependency: {path}')
    return manifest


def main():
    parser=argparse.ArgumentParser(description=__doc__,formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument('command',nargs='?',choices=['verify','extract'],default='verify')
    parser.add_argument('--archive',type=Path,default=Path(__file__).resolve().with_name('kuraflow-components.zip'))
    parser.add_argument('--output',type=Path,help='Required for extraction; use a new or empty directory')
    args=parser.parse_args()
    archive=args.archive.resolve()
    verify_archive(archive)
    print('Archive verified: 48 approved assets, all checksums and dependencies valid.')
    if args.command=='extract':
        if args.output is None:
            parser.error('extract requires --output')
        target=args.output.expanduser().resolve()
        if target.exists() and (not target.is_dir() or any(target.iterdir())):
            parser.error('--output must be a new or empty directory')
        target.mkdir(parents=True,exist_ok=True)
        with ZipFile(archive) as z:
            z.extractall(target)
        print(f'Extracted to: {target}')
    elif args.output is not None:
        parser.error('--output is only used with extract')


if __name__=='__main__':
    main()
