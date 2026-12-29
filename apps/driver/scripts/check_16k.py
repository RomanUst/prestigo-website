#!/usr/bin/env python3
"""Phase 103: do the native libraries of an Android build support 16 KB pages?

Run on the libraries of an unzipped .aab (64-bit folders only):

    python3 -I check_16k.py <unzipped aab>/base/lib/arm64-v8a/*.so <unzipped aab>/base/lib/x86_64/*.so

Every LOAD segment of every 64-bit library has to be aligned to 16384 bytes or
more. Prints OK and exits 0, or prints FAIL with the libraries at fault and
exits 1. It also fails when it was given nothing to check: no path, a path
that matched no file, or no 64-bit library among the files. Play Console's own
verdict on the uploaded bundle stays the authority.

Needs nothing but Python 3: no Android tools, no Java.
"""
import struct
import sys

PAGE = 16384
PT_LOAD = 1


def smallest_alignment(path):
    """Returns ('skip', reason), ('error', reason) or ('ok', smallest LOAD alignment)."""
    try:
        with open(path, 'rb') as handle:
            data = handle.read()
    except OSError:
        return 'error', 'cannot be read'
    if data[:4] != b'\x7fELF':
        return 'skip', 'not a library'
    if len(data) < 64:
        return 'error', 'cut short'
    if data[4] != 2:
        return 'skip', 'not 64-bit'
    order = '>' if data[5] == 2 else '<'
    try:
        offset = struct.unpack_from(order + 'Q', data, 0x20)[0]
        size, count = struct.unpack_from(order + 'HH', data, 0x36)
        loads = []
        for index in range(count):
            start = offset + index * size
            if struct.unpack_from(order + 'I', data, start)[0] == PT_LOAD:
                loads.append(struct.unpack_from(order + 'Q', data, start + 48)[0])
    except struct.error:
        return 'error', 'cut short'
    if not loads:
        return 'error', 'no LOAD segment'
    return 'ok', min(loads)


def main(paths):
    if not paths:
        print('FAIL no libraries given')
        return 1

    checked = 0
    bad = []
    for path in paths:
        state, detail = smallest_alignment(path)
        if state == 'skip':
            continue
        if state == 'error':
            bad.append('%s (%s)' % (path, detail))
            continue
        checked += 1
        if detail < PAGE:
            bad.append('%s (alignment %d)' % (path, detail))

    if bad:
        print('FAIL %d of %d file(s) do not support 16 KB pages:' % (len(bad), len(paths)))
        for line in bad:
            print('  ' + line)
        return 1
    if checked == 0:
        print('FAIL no libraries given: none of the %d file(s) is a 64-bit library' % len(paths))
        return 1
    print('OK %d 64-bit libraries, every LOAD segment aligned to %d bytes or more' % (checked, PAGE))
    return 0


if __name__ == '__main__':
    sys.exit(main(sys.argv[1:]))
