"""Replace hard-coded dark-theme colours in page stylesheets with theme tokens.
Works declaration by declaration so the replacement depends on the property."""
import re,sys,glob
NUM=r'\s*(\d*\.?\d+)\s*'
def alpha(m): return float(m.group(1))
DARK_BG={'#1a1a1a','#111','#111111','#0f0f0f','#151515','#181818','#1c1c1c','#1e1e1e','#222','#222222','#232323','#252525','#262626','#2a2a2a','#2b2b2b','#333','#333333','#141414','#121212','#202020','#242424','#1f1f1f','#2d2d2d','#0a0a0a','#000','#000000','#161616','#191919','#1d1d1d','#282828','#2c2c2c','#303030'}
LIGHT_TXT={'#eee','#eeeeee','#ddd','#dddddd','#ccc','#cccccc','#e0e0e0','#f0f0f0','#e5e5e5','#d0d0d0','#f5f5f5'}
MUTED_TXT={'#aaa','#aaaaaa','#999','#999999','#888','#888888','#777','#777777','#666','#666666','#bbb','#bbbbbb','#9ca3af','#6b7280','#a0a0a0','#808080','#b0b0b0'}
RULE_HEX={'#333','#333333','#444','#444444','#555','#555555','#2a2a2a','#3a3a3a','#404040','#383838','#2b2b2b','#222','#666'}
count=0
def fix(prop,val):
    global count
    p=prop.strip().lower(); o=val
    kind='border' if (p.startswith('border') or p.startswith('outline')) else 'bg' if p.startswith('background') else 'color' if p in('color','fill','stroke') else 'other'
    if p in ('box-shadow','text-shadow','filter') or kind=='other': 
        # still map brand hexes everywhere
        val=re.sub(r'#FFB612\b','var(--accent-yellow)',val,flags=re.I); val=re.sub(r'#EF3E42\b','var(--primary-red)',val,flags=re.I)
        if val!=o: count+=1
        return val
    def white(m):
        a=alpha(m)
        if kind=='border': return 'var(--rule)'
        if kind=='bg': return 'var(--hover)' if a<=.2 else m.group(0)
        return 'var(--ink)' if a>=.75 else 'var(--muted)'
    val=re.sub(r'rgba\(\s*255\s*,\s*255\s*,\s*255\s*,'+NUM+r'\)',white,val)
    def grey(m): return 'var(--rule)' if kind=='border' else ('var(--muted)' if kind=='color' else m.group(0))
    val=re.sub(r'rgba\(\s*(?:170\s*,\s*170\s*,\s*170|153\s*,\s*153\s*,\s*153|238\s*,\s*238\s*,\s*238)\s*,'+NUM+r'\)',grey,val)
    def black(m):
        a=alpha(m)
        if kind=='border': return 'var(--rule)'
        if kind=='bg': return 'var(--hover)' if a<=.5 else m.group(0)
        return m.group(0)
    val=re.sub(r'rgba\(\s*0\s*,\s*0\s*,\s*0\s*,'+NUM+r'\)',black,val)
    def red(m):
        a=alpha(m)
        if kind=='border': return 'var(--rule)' if a<.5 else 'var(--primary-red)'
        if kind=='bg': return 'var(--hover)' if a<=.3 else 'var(--primary-red)'
        return 'var(--primary-red)'
    val=re.sub(r'rgba\(\s*239\s*,\s*62\s*,\s*66\s*,'+NUM+r'\)',red,val)
    def gold(m):
        a=alpha(m)
        if kind=='bg': return 'var(--highlight-bg)' if a<=.3 else 'var(--accent-yellow)'
        return 'var(--accent-yellow)'
    val=re.sub(r'rgba\(\s*255\s*,\s*182\s*,\s*18\s*,'+NUM+r'\)',gold,val)
    val=re.sub(r'#FFB612\b','var(--accent-yellow)',val,flags=re.I); val=re.sub(r'#EF3E42\b','var(--primary-red)',val,flags=re.I)
    def hexr(m):
        h=m.group(0).lower()
        if kind=='bg' and h in DARK_BG: return 'var(--surface)'
        if kind=='color' and h in LIGHT_TXT: return 'var(--ink)'
        if kind=='color' and h in MUTED_TXT: return 'var(--muted)'
        if kind=='border' and h in RULE_HEX: return 'var(--rule)'
        return m.group(0)
    val=re.sub(r'#[0-9a-fA-F]{3,6}\b',hexr,val)
    if val!=o: count+=1
    return val
DECL=re.compile(r'(?P<prop>(?<![\w-])[a-zA-Z-]+)(?P<sep>\s*:\s*)(?P<val>[^;{}]+)(?=[;}])')
def process(css): return DECL.sub(lambda m: m.group('prop')+m.group('sep')+fix(m.group('prop'),m.group('val')),css)
for f in sys.argv[1:]:
    s=open(f).read(); before=count
    if f.endswith('.html'):
        s2=re.sub(r'(<style[^>]*>)(.*?)(</style>)',lambda m:m.group(1)+process(m.group(2))+m.group(3),s,flags=re.S)
    else: s2=process(s)
    if s2!=s: open(f,'w').write(s2); print(f'{f}: {count-before}')
print('total',count)
