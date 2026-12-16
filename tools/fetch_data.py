"""CommunityDragon からアイテムとチャンピオンのデータを取り込み、アプリ用の JSON にする。

使い方: python tools/fetch_data.py
出力: data/meta.json, data/items.json, data/champions/<alias>.json, data/icons/
ダウンロードしたものは tools/.cache に置き、2 回目からは使い回す（--refresh で取り直す）。
"""
import json
import re
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CACHE = ROOT / 'tools' / '.cache'
DATA = ROOT / 'data'
BASE = 'https://raw.communitydragon.org/latest/'
REFRESH = '--refresh' in sys.argv

# 取り込むチャンピオン（CommunityDragon の内部名）
CHAMPIONS = ['belveth', 'lillia', 'lulu']

# 説明文の <stats> の英語の名前 → アプリのステータスの名前
STAT_LABELS = {
    'Attack Damage': 'ad',
    'Ability Power': 'ap',
    'Health': 'hp',
    'Armor': 'armor',
    'Magic Resist': 'mr',
    'Attack Speed': 'as',
    'Critical Strike Chance': 'crit',
    'Critical Strike Damage': 'critDmg',
    'Ability Haste': 'ah',
    'Lethality': 'lethality',
    'Armor Penetration': 'armorPenPct',
    'Magic Penetration': 'magicPen',  # % 付きは magicPenPct にする
    'Life Steal': 'lifesteal',
    'Omnivamp': 'omnivamp',
    'Move Speed': 'ms',  # % 付きは msPct にする
    'Mana': 'mana',
    'Heal and Shield Power': 'hsp',
    'Tenacity': 'tenacity',
    'Base Health Regen': 'hpRegenPct',
    'Base Mana Regen': 'manaRegenPct',
}
PERCENT_KEYS = {'as', 'crit', 'critDmg', 'armorPenPct', 'lifesteal', 'omnivamp', 'hsp', 'tenacity',
                'hpRegenPct', 'manaRegenPct'}


def fetch(path, name=None):
    """CommunityDragon のファイルを取ってきて、キャッシュのパスを返す。"""
    CACHE.mkdir(parents=True, exist_ok=True)
    dest = CACHE / (name or path.replace('/', '_'))
    if REFRESH or not dest.exists():
        print('download', path)
        req = urllib.request.Request(BASE + path, headers={'User-Agent': 'LolBuildLab-data-fetch'})
        with urllib.request.urlopen(req) as r:
            dest.write_bytes(r.read())
    return dest


def load(path, name=None):
    return json.loads(fetch(path, name).read_text(encoding='utf-8'))


def strip_tags(s):
    return re.sub(r'<[^>]+>', '', s or '')


def parse_stats(description):
    """説明文の <stats> から、アイテムのステータスを読む。"""
    m = re.search(r'<stats>(.*?)</stats>', description or '', re.S)
    stats = {}
    if not m:
        return stats
    for line in re.split(r'<br\s*/?>', m.group(1)):
        text = strip_tags(line).strip()
        mm = re.match(r'([\d.]+)(%?)\s+(.+)$', text)
        if not mm:
            continue
        value, pct, label = float(mm.group(1)), mm.group(2), mm.group(3).strip()
        key = STAT_LABELS.get(label)
        if not key:
            print('  未対応のステータス:', label)
            continue
        if key == 'magicPen' and pct:
            key = 'magicPenPct'
        if key == 'ms' and pct:
            key = 'msPct'
        if key in PERCENT_KEYS or key in ('magicPenPct', 'msPct'):
            value = value / 100
        stats[key] = stats.get(key, 0) + value
    return stats


def asset_url(game_path):
    """/lol-game-data/assets/... を CommunityDragon の URL の後半に直す。"""
    p = game_path.replace('/lol-game-data/assets/', '').lower()
    return 'plugins/rcp-be-lol-game-data/global/default/' + p


def download_icon(game_path, dest):
    dest.parent.mkdir(parents=True, exist_ok=True)
    if dest.exists() and not REFRESH:
        return
    src = fetch(asset_url(game_path), 'icon_' + dest.name)
    dest.write_bytes(src.read_bytes())


def build_items(bin_items):
    en = {i['id']: i for i in load('plugins/rcp-be-lol-game-data/global/default/v1/items.json', 'items_en.json')}
    ja = {i['id']: i for i in load('plugins/rcp-be-lol-game-data/global/ja_jp/v1/items.json', 'items_ja.json')}

    def is_rift_final(i):
        b = bin_items.get(f'Items/{i["id"]}', {})
        groups = b.get('mItemGroups', [])
        if i['id'] >= 10000 or not i['inStore'] or i['requiredChampion'] or i['requiredAlly']:
            return False
        if 'Items/ItemGroups/ArenaLegendaryItems' in groups or not b.get('recipeItemLinks'):
            return False
        if 'Consumable' in i['categories'] or i['priceTotal'] > 5000:
            return False
        if 'Items/ItemGroups/Boots' in groups:
            # 2 段目の靴（ブーツから作るもの）。3 段目は条件付きなので候補にしない
            return 1001 in i['from']
        return not i['to'] and i['priceTotal'] >= 2000

    finals = [i for i in en.values() if is_rift_final(i)]
    keep = {}

    def add(iid):
        if iid in keep or iid not in en:
            return
        keep[iid] = en[iid]
        for c in en[iid]['from']:
            add(c)

    for i in finals:
        add(i['id'])
    final_ids = {i['id'] for i in finals}

    items = []
    for iid, i in sorted(keep.items()):
        b = bin_items.get(f'Items/{iid}', {})
        groups = b.get('mItemGroups', [])
        values = {}
        for v in b.get('mDataValues', []):
            if 'mName' in v and v['mName'] not in values:
                values[v['mName']] = round(v.get('mValue', 0.0), 6)
        if iid in final_ids:
            kind = 'boots' if 'Items/ItemGroups/Boots' in groups else 'legendary'
        else:
            kind = 'component' if i['from'] else 'basic'
        icon = f'data/icons/items/{iid}.png'
        download_icon(i['iconPath'], ROOT / icon)
        items.append({
            'id': iid,
            'name': ja[iid]['name'] if iid in ja else i['name'],
            'nameEn': i['name'],
            'kind': kind,
            'price': i['price'],
            'total': i['priceTotal'],
            'from': i['from'],
            'stats': parse_stats(i['description']),
            'values': values,
            'calcs': b.get('mItemCalculations', {}),
            'groups': [g.replace('Items/ItemGroups/', '') for g in groups if g.startswith('Items/ItemGroups/')],
            'icon': icon,
        })
    return items


SPELL_KEYS = ['Q', 'W', 'E', 'R']


def clean_values(spell):
    out = {}
    for v in spell.get('DataValues') or spell.get('mDataValues') or []:
        if 'name' in v:
            out[v['name']] = [round(x, 6) for x in v.get('values', [0.0] * 7)]
    return out


def build_champion(alias, summary_ja, st_ja):
    d = load(f'game/data/characters/{alias}/{alias}.bin.json', f'champ_{alias}.json')
    root = next(v for k, v in d.items() if k.endswith('CharacterRecords/Root'))

    def base(key):
        v = root.get(key)
        if isinstance(v, dict):
            return v.get('baseValue', 0.0)
        return v if v is not None else 0.0

    stats = {
        'hp': base('baseHPModifiable'), 'hpLv': base('hpPerLevelModifiable'),
        'ad': base('baseDamageModifiable'), 'adLv': base('damagePerLevelModifiable'),
        'armor': base('baseArmorModifiable'), 'armorLv': base('armorPerLevelModifiable'),
        'mr': base('baseMR'), 'mrLv': base('mrPerLevel'),
        'as': base('attackSpeedModifiable'), 'asRatio': base('attackSpeedRatioModifiable'),
        'asLv': base('attackSpeedPerLevelModifiable') / 100,
        'range': base('attackRangeModifiable'), 'ms': base('baseMoveSpeedModifiable'),
        'critMult': root.get('critDamageMultiplier', 2.0),
    }
    if not stats['asRatio']:
        stats['asRatio'] = stats['as']

    # すべての SpellObject を名前で引けるようにする（スキルの計算で、本体以外の値も使うため）
    spells = {}
    for k, v in d.items():
        if isinstance(v, dict) and v.get('__type') == 'SpellObject' and 'mSpell' in v:
            name = k.split('/')[-1]
            sp = v['mSpell']
            spells[name] = {
                'cooldown': [round(x, 4) for x in sp.get('cooldownTime', [])],
                'values': clean_values(sp),
                'calcs': sp.get('mSpellCalculations', {}),
            }

    keys = {}
    for key, spell_name in zip(SPELL_KEYS, root.get('spellNames', [])):
        keys[key] = spell_name.split('/')[-1]
    keys['P'] = root.get('mCharacterPassiveSpell', '').split('/')[-1]

    def tooltip(spell_name, part):
        return st_ja.get(f'generatedtip_spell_{spell_name.lower()}_{part}') or \
            st_ja.get(f'generatedtip_passive_{spell_name.lower()}_{part}') or ''

    abilities = {}
    for key, spell_name in keys.items():
        abilities[key] = {
            'spell': spell_name,
            'name': strip_tags(tooltip(spell_name, 'displayname')),
            'tooltip': tooltip(spell_name, 'tooltipextended'),
        }

    s = next(c for c in summary_ja if c['alias'].lower() == alias)
    icon = f'data/icons/champions/{alias}.png'
    download_icon(s['squarePortraitPath'], ROOT / icon)
    return {
        'alias': alias, 'id': s['id'], 'name': s['name'], 'title': s['description'],
        'roles': s['roles'], 'icon': icon,
        'ranged': stats['range'] > 300,
        'stats': stats, 'abilities': abilities, 'spells': spells,
    }


def main():
    meta = load('content-metadata.json', 'content-metadata.json')
    patch = '.'.join(meta['version'].split('.')[:2])
    print('patch', patch)

    bin_items = load('game/items.cdtb.bin.json', 'items_bin.json')
    items = build_items(bin_items)
    print('items', len(items), 'うち完成品', sum(1 for i in items if i['kind'] in ('legendary', 'boots')))

    summary_ja = load('plugins/rcp-be-lol-game-data/global/ja_jp/v1/champion-summary.json', 'champion_summary_ja.json')
    st_ja = load('game/ja_jp/data/menu/en_us/lol.stringtable.json', 'stringtable_ja.json')['entries']

    DATA.mkdir(exist_ok=True)
    (DATA / 'champions').mkdir(exist_ok=True)
    champs = []
    for alias in CHAMPIONS:
        c = build_champion(alias, summary_ja, st_ja)
        (DATA / 'champions' / f'{alias}.json').write_text(json.dumps(c, ensure_ascii=False, indent=1), encoding='utf-8')
        champs.append({'alias': alias, 'name': c['name'], 'icon': c['icon']})
        print('champion', alias, c['name'])

    (DATA / 'items.json').write_text(json.dumps(items, ensure_ascii=False, indent=1), encoding='utf-8')
    (DATA / 'meta.json').write_text(json.dumps({
        'patch': patch, 'gameVersion': meta['version'], 'champions': champs,
    }, ensure_ascii=False, indent=1), encoding='utf-8')
    print('done')


if __name__ == '__main__':
    main()
