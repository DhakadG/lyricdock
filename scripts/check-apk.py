#!/usr/bin/env python3
"""Would Android take this APK? The reasons it answers "There was a problem parsing the package", checked before anyone
downloads it: signature, alignment, an uncompressed resources.arsc, and every component in the manifest really there
(an activity-alias pointing at an activity the manifest doesn't declare is refused).   python3 scripts/check-apk.py x.apk"""
import re
import subprocess
import sys
import zipfile

apk = sys.argv[1]
bad = []


def run(*a):
    r = subprocess.run(a, capture_output=True, text=True)
    return r.returncode, r.stdout


if run('apksigner', 'verify', '--min-sdk-version', '26', apk)[0]:
    bad.append('the signature does not verify')
if run('zipalign', '-c', '-p', '4', apk)[0]:
    bad.append('not zip-aligned')
z = zipfile.ZipFile(apk)
if z.testzip():
    bad.append('damaged zip entry')
if z.getinfo('resources.arsc').compress_type:
    bad.append('resources.arsc is compressed (refused from Android 11 on)')
dex = b''.join(z.read(n) for n in z.namelist() if re.fullmatch(r'classes\d*\.dex', n))

tree = run('aapt', 'dump', 'xmltree', apk, 'AndroidManifest.xml')[1].splitlines()
pkg = next(m[1] for l in tree if (m := re.search(r'A: package="([^"]+)"', l)))
full = lambda n: pkg + n if n.startswith('.') else n if '.' in n else f'{pkg}.{n}'
KINDS = ('activity', 'activity-alias', 'service', 'receiver', 'provider')
parts, cur = [], None
for l in tree:
    if m := re.match(r'\s*E: ([\w-]+)', l):
        cur = {'kind': m[1], 'exported': None, 'filter': False} if m[1] in KINDS else None if m[1] not in ('intent-filter',) else cur
        if m[1] in KINDS:
            parts.append(cur)
        elif m[1] == 'intent-filter' and parts:
            parts[-1]['filter'] = True
            cur = None
    elif cur and (m := re.search(r'A: android:(name|targetActivity|exported)\([^)]*\)=(?:"([^"]*)"|\S+ \S*?(0x\w+))', l)):
        cur[m[1]] = m[2] if m[2] is not None else m[3]
acts = {full(p['name']) for p in parts if p['kind'] == 'activity'}
for p in parts:
    n = full(p['name'])
    if p['kind'] == 'activity-alias':
        if full(p.get('targetActivity', '')) not in acts:
            bad.append(f"{n} points at {full(p.get('targetActivity', ''))}, which the manifest doesn't declare")
    elif ('L' + n.replace('.', '/') + ';').encode() not in dex:
        bad.append(f'{n} has no class in the APK')
    if p['filter'] and p['exported'] is None:
        bad.append(f'{n} has an intent filter but no android:exported (refused from Android 12 on)')
if not parts:
    bad.append('no components read from the manifest')
# Not a fault in the APK, but downloaded ones are refused for it ("App blocked to protect your device", in some countries):
# https://developers.google.com/android/play-protect/warning-dev-guidance
for s in ('BIND_NOTIFICATION_LISTENER_SERVICE', 'BIND_ACCESSIBILITY_SERVICE', 'READ_SMS', 'RECEIVE_SMS'):
    if any(f'"android.permission.{s}"' in l for l in tree):
        print(f'note {pkg} declares {s}: Play Protect may block it when installed from a browser or file manager')
for b in bad:
    print('BAD ', b)
if not bad:
    print(f'ok   {pkg}: signed, aligned, {len(parts)} components present')
sys.exit(bool(bad))
