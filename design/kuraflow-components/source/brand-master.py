from pathlib import Path
from html import escape
import json

import argparse
_parser=argparse.ArgumentParser(description="Rebuild the approved Kuraflow vector master")
_parser.add_argument("--output", type=Path, default=Path(__file__).resolve().parent/"generated-master")
OUT=_parser.parse_args().output.resolve()
(OUT/"assets").mkdir(parents=True, exist_ok=True)
INK='#26343D'
PAPER='#F5F4EF'
BLUE='#406CF2'

# Custom centerlines: these brand letterforms are constructed independently of fonts.
# (path, orientation) lets the second version have deliberate thick/thin contrast.
KANJI=[
 [
 ('M9 27 48 5 88 27','d'),
 ('M35 28H64','h'),
 ('M26 40H76V63H26','m'),
 ('M27 51H75','h'),
 ('M26 40V65Q26 82 13 96','v'),
 ('M37 77H78V98H37Z','m'),
 ],
 [
 ('M7 17 20 25','d'),('M3 43 17 51','d'),('M7 92 23 70','d'),
 ('M55 5V17','v'),('M32 24H91','h'),
 ('M51 33 37 51H79L70 37','d'),
 ('M42 63V76Q42 91 30 100','v'),('M62 64V99','v'),
 ('M82 63V86Q82 97 93 97H101','v')
 ]
]
KANA=[
 [('M30 5 15 28','d'),('M26 19H79Q73 66 21 94','m')],
 [('M16 8H68','h'),('M9 33H80Q75 76 25 96','m')],
 [('M9 19H80Q72 70 24 95','m')],
 [('M15 20H77V83H15Z','m')]
]
LATIN_A=[
 [('M7 2V80','v'),('M58 2 10 45 61 80','d')],
 [('M8 27V59Q8 80 29 80H33Q50 80 50 62V27','v')],
 [('M8 80V28','v'),('M8 48Q8 28 29 28H39','m')],
 [('M52 80V29H30Q8 29 8 50V59Q8 80 30 80H52','m')],
 [('M8 80V2H64','m'),('M8 37H55','h')],
 [('M8 2V65Q8 80 25 80H29','v')],
 [('M30 28H33Q54 28 54 49V59Q54 80 33 80H30Q8 80 8 59V49Q8 28 30 28Z','m')],
 [('M5 28 17 80 36 46 55 80 67 28','d')]
]
LATIN_B=[
 [('M7 2V80','v'),('M62 2 12 43 65 80','d')],
 [('M8 27V63Q8 80 26 80H40Q56 80 56 63V27','v')],
 [('M8 80V28','v'),('M8 44Q8 28 25 28H44','m')],
 [('M9 32Q12 25 30 25H40Q60 25 60 43V80','m'),('M60 50H28Q8 50 8 65Q8 80 28 80H60','m')],
 [('M8 80V2H70','m'),('M8 37H59','h')],
 [('M8 2V67Q8 80 24 80H33','v')],
 [('M27 28H43Q61 28 61 45V63Q61 80 43 80H27Q8 80 8 63V45Q8 28 27 28Z','m')],
 [('M5 28 19 80 42 40 65 80 79 28','d')]
]
LATIN_WIDTHS_A=[66,60,48,63,73,38,66,74]
LATIN_WIDTHS_B=[72,65,53,72,78,42,72,86]

STYLES={
'a':dict(name='轨道',base=8.2,latin=10.5,radius='round',sx=1,latin_sx=1,cnspace=20,jpspace=14,enspace=9),
'b':dict(name='宽构',base=9.2,latin=12,radius='miter',sx=1.12,latin_sx=1.035,cnspace=14,jpspace=10,enspace=8)
}
NAMES={'kanji':'倉流','latin':'KuraFlow','kana':'クラフロ'}

def line(d,orientation,key,latin=False):
    s=STYLES[key];width=s['latin'] if latin else s['base']
    if key=='b':width*=dict(h=.67,v=1.1,d=.92,m=1)[orientation]
    # Square terminals; restrained curved turns are in the actual path, not a font effect.
    return f'<path d="{d}" fill="none" stroke="currentColor" stroke-width="{width:.3f}" stroke-linecap="butt" stroke-linejoin="{s["radius"]}"/>'

def make_word(key,lang):
    s=STYLES[key];pos=0;chunks=[]
    if lang=='kanji':
        chars=KANJI;widths=[102,111];space=s['cnspace'];height=108;sx=s['sx']
    elif lang=='kana':
        chars=KANA;widths=[90]*4;space=s['jpspace'];height=104;sx=s['sx']
    else:
        chars=LATIN_A if key=='a' else LATIN_B
        widths=LATIN_WIDTHS_A if key=='a' else LATIN_WIDTHS_B
        space=s['enspace'];height=88;sx=s['latin_sx']
    for char,w in zip(chars,widths):
        chunks.append(f'<g transform="translate({pos} 0)">'+''.join(line(d,o,key,lang=='latin') for d,o in char)+'</g>')
        pos+=w+space
    # 8 px source margin keeps diagonal, square terminals inside the viewBox.
    return '<g transform="translate(8 8)"><g transform="scale('+str(sx)+' 1)">'+''.join(chunks)+'</g></g>',(pos-space)*sx+16,height+16

WORDS={(key,lang):make_word(key,lang) for key in STYLES for lang in NAMES}

def word(key,lang,x,y,w,color=INK):
    g,bw,bh=WORDS[(key,lang)];sc=w/bw
    return f'<g transform="translate({x} {y}) scale({sc})" color="{color}">{g}</g>',bh*sc

def mark(key,x,y,size,color=INK):
    # Extracted from the three right-hand strokes of 流, with its bent exit preserved.
    strokes=KANJI[1][-3:]
    paths=''.join(line(d,o,key) for d,o in strokes)
    return f'<g color="{color}" transform="translate({x} {y}) scale({size/78})"><g transform="translate(-26 -59)">{paths}</g></g>'

def txt(text,x,y,size=15,color='#69747C',anchor='start',spacing=0):
    return f'<text x="{x}" y="{y}" font-family="Hiragino Sans, Arial, sans-serif" font-size="{size}" fill="{color}" text-anchor="{anchor}" letter-spacing="{spacing}">{escape(text)}</text>'
def rect(x,y,w,h,fill,rx=0):return f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}"/>'
def svg(w,h,body,title):
    return f'<svg xmlns="http://www.w3.org/2000/svg" width="{w}" height="{h}" viewBox="0 0 {w} {h}" role="img"><title>{escape(title)}</title>{body}</svg>'


# Evolve the accepted A skeleton. These are optical contour changes, not a font swap.
KANJI[0][0]=('M10 27 44 7Q48 4 52 7L87 27','d')
KANJI[0][2]=('M26 40H70Q76 40 76 46V57Q76 63 70 63H26','m')
KANJI[0][5]=('M42 77H73Q78 77 78 82V93Q78 98 73 98H42Q37 98 37 93V82Q37 77 42 77Z','m')
KANJI[1][-1]=('M82 63V84Q82 97 95 97H103','v')
KANA[0][1]=('M26 19H74Q80 19 78 25Q69 68 21 94','m')
KANA[1][1]=('M9 33H74Q80 33 78 39Q70 79 25 96','m')
KANA[2][0]=('M9 19H74Q80 19 78 25Q69 71 24 95','m')
KANA[3][0]=('M22 20H70Q77 20 77 27V76Q77 83 70 83H22Q15 83 15 76V27Q15 20 22 20Z','m')
LATIN_A=[
 [('M7 2V80','v'),('M55 3 15 39Q10 43 15 47L57 79','d')],
 [('M8 27V58C8 73 16 81 29 81C43 81 51 73 51 59V27','v')],
 [('M8 80V28','v'),('M8 49C8 36 18 28 30 28H39','m')],
 [('M52 84.8V29H31C16 29 8 39 8 54C8 69 16 80 31 80H52','m')],
 [('M8 80V10Q8 2 16 2H62','m'),('M8 37H52','h')],
 [('M8 2V63Q8 80 26 80H29','v')],
 [('M31 28C15 28 7 38 7 54C7 71 15 81 31 81C47 81 55 71 55 54C55 38 47 28 31 28Z','m')],
 [('M5 28 15 72Q18 82 23 73L32 54Q36 46 40 54L49 73Q54 82 57 72L67 28','d')]
]
LATIN_WIDTHS_A=[62,61,48,63,70,38,66,74]
STYLES={'a':dict(name='轻流',base=7.7,latin=9.6,radius='round',sx=1,latin_sx=1,cnspace=18,jpspace=12,enspace=7.5)}
WORDS={('a',lang):make_word('a',lang) for lang in NAMES}

PALETTES={
'apricot':dict(name='午夜蓝 × 杏橙',bg='#F7F3EA',ink='#273C58',accent='#EDAD7D',tone='#AF623C',light='#F7F3EA'),
'lilac':dict(name='深墨 × 浅紫',bg='#29363F',ink='#F1F5EE',accent='#C4AFE9',tone='#C4AFE9',light='#F1F5EE'),
'mist':dict(name='暖白 × 雾蓝',bg='#FBF8F2',ink='#354C62',accent='#A7BED4',tone='#6A89A8',light='#FBF8F2')
}

def friendly_word(lang,x,y,w,ink,flow=None):
    if lang!='latin' or flow is None:return word('a',lang,x,y,w,ink)[0]
    parts=[];pos=0;s=STYLES['a']
    for i,(ch,wd) in enumerate(zip(LATIN_A,LATIN_WIDTHS_A)):
        color=ink if i<4 else flow
        parts.append(f'<g transform="translate({pos} 0)" color="{color}">'+''.join(line(d,o,'a',True) for d,o in ch)+'</g>')
        pos+=wd+s['enspace']
    bw=WORDS[('a','latin')][1]
    return f'<g transform="translate({x} {y}) scale({w/bw})"><g transform="translate(8 8)">'+''.join(parts)+'</g></g>'

def icon(x,y,size,bg,fg):
    return rect(x,y,size,size,bg,size*.22)+mark('a',x+size*.13,y+size*.22,size*.72,fg)


# The three confirmed surfaces are exact palette copies from v10.
# Only their missing counterparts are added.
SURFACES={
'apricot':{
 'light':dict(PALETTES['apricot']),
 'dark':dict(name='深墨 × 杏橙',bg='#29363F',ink='#F1F5EE',accent='#EDAD7D',tone='#EDAD7D',light='#F1F5EE')},
'lilac':{
 'light':dict(name='白底 × 紫色',bg='#F7F3EA',ink='#29363F',accent='#C4AFE9',tone='#8060AD',light='#F7F3EA'),
 'dark':dict(PALETTES['lilac'])},
'mist':{
 'light':dict(PALETTES['mist']),
 'dark':dict(name='深墨 × 雾蓝',bg='#29363F',ink='#F1F5EE',accent='#A7BED4',tone='#A7BED4',light='#F1F5EE')}
}
ROLES={'apricot':('门店端','杏橙'),'lilac':('管理端','浅紫'),'mist':('平台端','雾蓝')}
ICON_INK={'apricot':'#273C58','lilac':'#29363F','mist':'#354C62'}
CONFIRMED={('apricot','light'),('lilac','dark'),('mist','light')}

def surface_word(slug,mode,lang,x,y,w):
    p=SURFACES[slug][mode]
    return friendly_word(lang,x,y,w,p['ink'],p['tone'] if lang=='latin' else None)

def surface_icon(slug,x,y,size):
    return icon(x,y,size,PALETTES[slug]['accent'],ICON_INK[slug])

def plate(slug,mode):
    p=SURFACES[slug][mode]
    body=rect(0,0,960,480,p['bg'])
    body+=surface_word(slug,mode,'latin',33,66,780)
    body+=surface_icon(slug,830,88,92)
    body+=surface_word(slug,mode,'kanji',37,281,205)
    body+=surface_word(slug,mode,'kana',320,315,280)
    return body

for slug,variants in SURFACES.items():
    for mode,p in variants.items():
        prefix=f'{slug}-{mode}'
        for lang,name in NAMES.items():
            _,w,h=WORDS[('a',lang)]
            body=surface_word(slug,mode,lang,0,0,w)
            (OUT/'assets'/f'{prefix}-{lang}.svg').write_text(svg(w,h,body,name))
        body=surface_word(slug,mode,'kanji',12,12,260)+surface_word(slug,mode,'latin',12,174,455)+surface_word(slug,mode,'kana',12,286,250)
        (OUT/'assets'/f'{prefix}-combined.svg').write_text(svg(490,380,body,'倉流 / KuraFlow / クラフロ'))
        body=surface_icon(slug,12,14,70)+surface_word(slug,mode,'latin',104,13,470)
        (OUT/'assets'/f'{prefix}-horizontal.svg').write_text(svg(590,104,body,'倉流 · 横向组合'))
        body=mark('a',12,13,86,p['ink'])
        (OUT/'assets'/f'{prefix}-symbol.svg').write_text(svg(112,84,body,'倉流 · 流的三条轨迹'))
        (OUT/'assets'/f'{prefix}-plate.svg').write_text(svg(960,480,plate(slug,mode),f'{ROLES[slug][0]} · {mode}底板'))
    body=surface_icon(slug,0,0,256)
    (OUT/'assets'/f'{slug}-app-icon.svg').write_text(svg(256,256,body,'倉流 · 应用图标'))

# Three colour identities × two surfaces; identical glyph proportions in all panels.
body=rect(0,0,1440,1460,'#F4F3F1')
body+=txt('倉流 / 三色 × 明暗底板',42,57,22,'#354C62')
body+=txt('同一字形 · 相同比例',1398,56,15,'#65717A','end')
body+=txt('白底 / 浅色底板',42,113,17,'#354C62')+txt('黑底 / 深色底板',762,113,17,'#354C62')
for i,slug in enumerate(SURFACES):
    y=140+i*420
    for j,mode in enumerate(['light','dark']):
        p=SURFACES[slug][mode];x=j*720;role,color=ROLES[slug]
        body+=rect(x,y,720,420,p['bg'])
        body+=txt(f'{role} / {color}',x+40,y+45,18,p['ink'])
        body+=txt('沿用配色' if (slug,mode) in CONFIRMED else '补充底板',x+680,y+43,13,p['ink'],'end')
        body+=surface_word(slug,mode,'latin',x+31,y+106,548)
        body+=surface_icon(slug,x+608,y+120,80)
        body+=surface_word(slug,mode,'kanji',x+35,y+265,174)
        body+=surface_word(slug,mode,'kana',x+266,y+294,219)
body+=txt('橙色白底、蓝色白底、紫色深底沿用已确认配色；补齐另外三种底板。',42,1431,14,'#65717A')
(OUT/'six-surface-system.svg').write_text(svg(1440,1460,body,'倉流 · 橙蓝紫三组配色的浅底和深底'))

# Explain the actual source geometry rather than attributing invented symbolism.
body=rect(0,0,1440,1030,'#F7F3EA')
body+=txt('创意来源 / 从名字里提取字形特征',54,61,22,'#273C58')
body+=txt('01 / 倉：紧凑的围合结构',54,140,18,'#273C58')
body+=txt('02 / 流：保留三条末笔',535,140,18,'#273C58')
body+=txt('03 / 抽取为独立符号',1008,140,18,'#273C58')
# Individual glyphs are the same paths used in the brand, with no replacement font.
for idx,x in [(0,88),(1,568)]:
    strokes=KANJI[idx]
    paths=''
    for k,(d,o) in enumerate(strokes):
        color='#AF623C' if idx==1 and k>=len(strokes)-3 else '#273C58'
        paths+=f'<g color="{color}">{line(d,o,"a")}</g>'
    body+=f'<g transform="translate({x} 202) scale(2.8)">{paths}</g>'
body+=mark('a',1040,283,243,'#AF623C')
body+=txt('保留屋顶、内部层次和口部',54,565,16,'#65717A')
body+=txt('左弯、中直、右转',535,565,16,'#65717A')
body+=txt('从「流」中直接取出三笔',1008,565,16,'#65717A')
body+=txt('字形语言 / 方正骨架，柔和转角',54,682,19,'#273C58')
body+=friendly_word('latin',46,735,980,'#273C58','#AF623C')
body+=txt('u、a、o、w 的连续曲线，让现代字形保留亲近感。',54,986,16,'#65717A')
(OUT/'design-origin.svg').write_text(svg(1440,1030,body,'倉流 · 字形与图标的实际设计来源'))

# Small-size review retains 420 x 912 CSS mobile layouts for the three portals.
ROLE_ORDER=['mist','apricot','lilac']
NAV={'mist':['厨房管理','平台设置'],'apricot':['商品订货','我的订单','月结账单'],'lilac':['经营概览','商品管理','门店管理','订单与配货']}
body=rect(0,0,1440,1510,'#ECEFF3')+txt('倉流 / 桌面与手机小尺寸检查',38,58,22,'#354C62')
body+=txt('手机：420 × 912 CSS',1402,57,15,'#65717A','end')
for i,slug in enumerate(ROLE_ORDER):
    role,color=ROLES[slug];mode='dark' if slug=='lilac' else 'light';p=SURFACES[slug][mode]
    x=38+i*472;y=136
    body+=txt(f'{role} · {color}',x,109,18,'#354C62')
    body+=rect(x,y,420,278,'#FAFBFC',9)+rect(x,y,126,278,'#43505C',9)+rect(x+117,y,9,278,'#43505C')
    body+=surface_icon(slug,x+12,y+16,24)+surface_word(slug,'dark','latin',x+43,y+18,72)
    for j,t in enumerate(NAV[slug]):body+=txt(t,x+14,y+89+j*41,11,'#E7EDF2')
    body+=rect(x+126,y,294,47,p['bg'])+txt(role,x+145,y+29,12,p['ink'])
    body+=txt(NAV[slug][0],x+145,y+88,17,'#354C62')
    for j in range(3):body+=rect(x+145,y+112+j*45,253,31,'#EDF1F5',5)
    y=462
    body+=rect(x,y,420,912,'#FAFBFC',20)+rect(x,y+56,420,75,p['bg'])
    body+=txt('9:41',x+23,y+34,15,'#354C62')
    body+=surface_icon(slug,x+17,y+76,35)+surface_word(slug,mode,'kanji',x+63,y+73,80)
    body+=txt(role,x+392,y+100,13,p['ink'],'end')
    body+=txt(NAV[slug][0],x+22,y+179,24,'#354C62')
    for j in range(3):body+=rect(x+22,y+216+j*120,376,101,'#EDF1F5',7)
    body+=txt('页面布局示意',x+22,y+649,14,'#7E8892')+rect(x+140,y+892,140,5,'#354C62',3)
body+=txt('独立展示各端的品牌位置；空布局，无业务记录。',38,1441,15,'#65717A')
(OUT/'size-review.svg').write_text(svg(1440,1510,body,'倉流 · 三端桌面和手机品牌小尺寸预览'))

manifest={'names':NAMES,'roles':{s:{'portal':ROLES[s][0],'color':ROLES[s][1]} for s in SURFACES},'surfaces':SURFACES,'confirmed':sorted([list(x) for x in CONFIRMED]),'status':'local brand review only'}
(OUT/'manifest.json').write_text(json.dumps(manifest,ensure_ascii=False,indent=2))
