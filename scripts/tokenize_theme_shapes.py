"""Second migration pass for Hub 3.1: make box outlines, corner radii, shadows
and small-label fonts in the page stylesheets follow theme tokens, so a theme
can change the site's shapes as well as its colours.

  border ... var(--primary-red)   -> var(--box)
  border ... var(--accent-yellow) -> var(--box-hover)
  border-radius: <px>             -> var(--radius-sm); 999px -> var(--radius-pill)
  box-shadow: X                   -> var(--shadow-off, X)
  font-family: var(--font-title)  -> var(--font-label) in rules whose font-size is small
"""
import re, sys
n = dict(box=0, radius=0, shadow=0, label=0)
SMALL = re.compile(r'font-size\s*:\s*(?:var\(--text-(?:2xs|xs|sm|base)\)|0?\.\d+rem|1rem|0?\.\d+em|(?:9|1[0-6])px)\s*(?:!important)?\s*[;}]')

def decl(m):
    prop, sep, val = m.group('prop'), m.group('sep'), m.group('val')
    p = prop.lower(); o = val
    if p.startswith('border') and 'radius' not in p:
        val = val.replace('var(--primary-red)', 'var(--box)').replace('var(--accent-yellow)', 'var(--box-hover)')
        if val != o: n['box'] += 1
    elif p == 'border-radius':
        def r(mm):
            px = float(mm.group(1))
            return 'var(--radius-pill)' if px >= 99 else ('var(--radius-sm)' if px > 0 else mm.group(0))
        val = re.sub(r'(\d+(?:\.\d+)?)px', r, val)
        if val != o: n['radius'] += 1
    elif p == 'box-shadow' and 'var(--shadow-off' not in val and val.strip() not in ('none', 'none !important'):
        imp = ' !important' if '!important' in val else ''
        val = 'var(--shadow-off, ' + val.replace('!important', '').strip() + ')' + imp
        n['shadow'] += 1
    return prop + sep + val

DECL = re.compile(r'(?P<prop>(?<![\w-])[a-zA-Z-]+)(?P<sep>\s*:\s*)(?P<val>[^;{}]+)(?=[;}])')
BLOCK = re.compile(r'\{([^{}]*)\}')

def block(m):
    body = m.group(1)
    if 'var(--font-title)' in body and SMALL.search(body + ';'):
        body = body.replace('var(--font-title)', 'var(--font-label)'); n['label'] += 1
    return '{' + body + '}'

def process(css):
    return BLOCK.sub(block, DECL.sub(decl, css))

for f in sys.argv[1:]:
    s = open(f).read()
    s2 = re.sub(r'(<style[^>]*>)(.*?)(</style>)', lambda m: m.group(1) + process(m.group(2)) + m.group(3), s, flags=re.S) if f.endswith('.html') else process(s)
    if s2 != s: open(f, 'w').write(s2)
print(n)
