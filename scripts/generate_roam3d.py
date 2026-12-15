"""Run python scripts/generate_roam3d.py --all --dry-run before --all.
Requires Pillow and NumPy. Edit roam3d_rooms.py after reviewing --analyze output.
"""
import argparse
import json
import math
from collections import Counter, defaultdict
from functools import lru_cache
from pathlib import Path

from PIL import Image, ImageDraw

from build_furniture_catalog import parse_obj_bounds
from roam3d_rooms import DETAILS, ROOMS
from roam3d_catalog import build_index
from roam3d_decorations import decorate, mini_texture
from roam3d_selection import Selector, measure, palette, select_floor

ROOT = Path(__file__).resolve().parents[1]
LOCATIONS = ROOT / 'data/locations'
ANGLES = {'X': -1.5708, 'Z': 3.1416, '-X': 1.5708, '-Z': 0}


@lru_cache(None)
def dimensions(path, scale):
    _, low, high = parse_obj_bounds(path)
    return [(b-a)*scale for a,b in zip(low,high)]


def navigation(boxes):
    # Same 21x21 grid, padding and diagonal moves as Roam3DStage.
    def clear(x,z):
        return all(abs(x-a)>w+.25 or abs(z-b)>d+.25 for a,b,w,d in boxes)

    free = {(i,j) for i in range(21) for j in range(21)
            if clear(i*.5-5.2,j*.5-5.2)}
    pending = [(10,10)]
    reached = set()
    while pending:
        i,j = pending.pop()
        if (i,j) in free and (i,j) not in reached:
            reached.add((i,j))
            pending.extend((i+a,j+b) for a in (-1,0,1) for b in (-1,0,1))

    def reachable(x,z,sit=False):
        i,j = (math.floor((v+5.2)*2+.5) for v in (x,z))
        if sit:  # Renderer allows blocked final cell only.
            return any((i+a,j+b) in reached for a in (-1,0,1) for b in (-1,0,1))
        return clear(x,z) and (i,j) in reached
    return reachable


def fit(layout, room, selector, source, boxes, points):
    """Backtrack when a later anchor or a seat approach would be blocked."""
    local = Counter()
    result = []
    attempts = 0
    failure = ''

    def place(index):
        nonlocal attempts, failure
        if index == len(layout):
            return True
        kind, x, z, *direction = layout[index]
        angle = ANGLES[direction[0] if direction else ('X' if x < z else 'Z')]
        s, c = math.sin(angle), math.cos(angle)
        name = ('extra_' if room == 'doctor_office' else '') + f'{kind}_{index+1}'
        for model in selector.ranked(room, kind, local):
            w, h, d = measure(source, model)
            dx, dz = (abs(w*c)+abs(d*s))/2, (abs(w*s)+abs(d*c))/2
            if abs(x)+dx > 5.7 or abs(z)+dz > 5.7:
                continue
            if h >= .08 and any(abs(x-a)<dx+u and abs(z-b)<dz+v for a,b,u,v in boxes):
                continue
            # Reserve room for later anchors, especially tightly stacked cargo.
            if h >= .08 and any(k != 'rug' and abs(x-a)<dx+.23 and abs(z-b)<dz+.23
                                for k,a,b,*_ in layout[index+1:]):
                continue
            seats = []
            if kind in ('sofa','chair'):
                offsets = (-min(w*.23,.6), min(w*.23,.6)) if kind=='sofa' and w>=1.9 else (0,)
                for n, offset in enumerate(offsets):
                    seats.append(dict(id=f'wp_{name}_{n}', anim='Sit', y=.30,
                                      x=round(x+c*offset-s*d*.46,2),
                                      z=round(z-s*offset-c*d*.46,2),
                                      facing=1 if c>s else -1))
            if h >= .08:
                boxes.append((x,z,dx,dz))
                reachable = navigation(boxes)
                if not all(reachable(p['x'],p['z'],p['anim']=='Sit') for p in points+seats):
                    boxes.pop()
                    continue
            prop = dict(id=name, scale=model['scale'], rotY=angle, x=x, z=z)
            if kind == 'rug':
                prop['y'] = .01
            points.extend(seats)
            local[model['id']] += 1
            result.append((prop, model))
            attempts += 1
            if attempts > 300:
                raise ValueError(f'No feasible placement near {failure or name}')
            if place(index+1):
                return True
            result.pop()
            local[model['id']] -= 1
            if seats:
                del points[-len(seats):]
            if h >= .08:
                boxes.pop()
        failure = name
        return False

    if not place(0):
        raise ValueError(f'No candidates fit {failure}')
    return result


def scene_urls(scene):
    yield scene['floorTexture']
    for prop in scene['props']:
        for mesh in [prop, *prop.get('parts', [])]:
            yield mesh['objUrl']
            yield mesh['textureUrl']


# Anchor accents to the final layout so they follow changes to furniture positions.
# Each entry is (prop id, color, height, offset along the prop's facing direction).
WARM, SCREEN, AMBER, WHITE = '#ffbc76', '#65dfff', '#ff943e', '#c7e8ff'
ACCENTS = {
    'bar': [('bar_5', AMBER, 1.75, .65), ('wine_2', '#ff747e', 1.6, .8)],
    'bridge': [('control_1', SCREEN, 1.6, .85), ('control_3', SCREEN, 1.6, .85),
               ('workstation_8', WHITE, 1.65, .5)],
    'canteen': [('counter_1', WARM, 1.9, .7), ('counter_16', WARM, 1.9, .7)],
    'command_corridor': [('display_1', SCREEN, 1.5, .8), ('display_5', SCREEN, 1.5, .8)],
    'doctor_office': [('desk_main', WARM, 1.75, .45), ('extra_night_6', WARM, 1.25, .25)],
    'doctor_quarters': [('night_2', WARM, 1.3, .3), ('console_5', SCREEN, 1.55, .75)],
    'dorm_corridor': [('console_4', WHITE, 1.5, .8)],
    'engineering': [('reactor_1', AMBER, 1.8, 1), ('workstation_8', SCREEN, 1.6, .55)],
    'greenhouse': [('grow_1', '#bbffb0', 1.85, .9), ('grow_4', '#ffdf91', 1.85, .9)],
    'living_room': [('display_1', SCREEN, 1.6, .85), ('counter_8', WARM, 1.85, .6)],
    'lounge': [('counter_4', WARM, 1.9, .6), ('coffee_14', '#ffda99', 1.65, 0)],
    'lower_corridor': [('console_10', SCREEN, 1.55, .75), ('radio_5', AMBER, 1.4, .6)],
    'lower_deck': [('server_1', SCREEN, 1.55, .8), ('radio_15', AMBER, 1.5, .6)],
    'main_corridor': [('console_1', WHITE, 1.65, .8), ('console_9', SCREEN, 1.65, .8)],
    'medical_center': [('monitor_2', SCREEN, 1.55, .55), ('monitor_12', SCREEN, 1.55, .55),
                       ('labdesk_14', WHITE, 1.85, .5)],
    'meeting_lounge': [('night_15', WARM, 1.35, .35), ('night_16', WARM, 1.35, .35)],
    'prts_comms': [('server_1', SCREEN, 1.65, .8), ('server_9', SCREEN, 1.65, .8),
                   ('control_7', '#afaaff', 1.65, .65)],
    'training_room': [('bag_2', WARM, 2.4, .9), ('water_13', WHITE, 1.65, .6)],
    'upper_deck': [('radio_12', AMBER, 1.5, .6), ('radio_13', AMBER, 1.5, .6)],
    'warehouse': [('rack_2', AMBER, 2.2, 1), ('rack_15', WARM, 2.2, 1)],
}


def room_lighting(room, props):
    by_id = {p['id']: p for p in props}
    lights = []
    for key, color, y, offset in ACCENTS.get(room, []):
        prop = by_id[key]
        angle = prop.get('rotY', 0)
        lights.append(dict(id=key, type='point', color=color,
                           x=round(prop['x'] - math.sin(angle)*offset, 3), y=y,
                           z=round(prop['z'] - math.cos(angle)*offset, 3),
                           intensity=round(1.15*y*y, 2), distance=round(y+2, 2)))
    return dict(lights=lights)


def generate(room, old, selector, models, floors, source, reference, used_floors):
    assets = {}
    def url(path, mini=False):
        path = source / path
        name = 'detail_' + path.name if mini else path.name
        if not path.is_file():
            raise ValueError(f'{room}: missing asset {path}')
        asset = mini_texture(path) if mini else path
        if assets.setdefault(name, asset) != asset:
            raise ValueError(f'{room}: conflicting asset {name}')
        return f'/assets/locations/{room}/props/{name}'

    def resolve(ref):
        name = Path(ref).name
        return assets.get(name, LOCATIONS/room/'props'/name)

    floor, layout = ROOMS[room]
    props, points, boxes = [], [], []
    # Preserve the original hand-authored office and replace only our additions.
    if room == 'doctor_office':
        props.extend(p for p in old['props'] if 'surface' not in p and not p['id'].startswith('extra_'))
        points.extend(dict(p) for p in old['waypoints'] if not p['id'].startswith(('wp_extra_', 'wp_floor_')))
        for wp in points:
            if wp['id'] in ('wp_sofa_left','wp_sofa_right'):
                wp['y'] = .30
        for prop in props:
            path = LOCATIONS/room/'props'/Path(prop['objUrl']).name
            w,h,d = dimensions(path,prop['scale'])
            if h >= .08:
                if abs(math.sin(prop['rotY'])) > .5:
                    w,d = d,w
                boxes.append((prop['x'],prop['z'],w/2,d/2))
    selected = fit(layout + DETAILS[room], room, selector, source, boxes, points)
    def append(prop, model):
        meshes = []
        for part in model['parts']:
            mesh = dict(objUrl=url(part['obj']), textureUrl=url(part['texture'], mini='surface' in prop))
            for key in ('matrix','cutout'):
                if key in part:
                    mesh[key] = part[key]
            meshes.append(mesh)
        prop.update(meshes[0])
        if len(meshes) > 1:
            prop['parts'] = meshes[1:]
        props.append(prop)
    for prop, model in selected:
        append(prop, model)
    for prop, model in decorate(room, props, models, source, resolve):
        append(prop, model)
    selector.usage.update({model['id'] for _,model in selected})
    chosen = select_floor(room, floor, floors, reference, source, used_floors)
    used_floors[Path(chosen).name] += 1
    reachable = navigation(boxes)
    for wp in points:
        if not reachable(wp['x'],wp['z'],wp['anim']=='Sit'):
            raise ValueError(f"{room}: no approach to {wp['id']}")
    for x,z in [(0,0),(-2,2),(2,-2),(0,3.5),(3,2),(-2,-2),(0,-3.5),(-3,0)]:
        if reachable(x,z) and all(math.hypot(x-p['x'],z-p['z'])>1 for p in points):
            points.append(dict(id=f'wp_floor_{len(points)}',x=x,z=z,
                               facing=-1 if x>0 else 1,anim='Relax'))
    if sum(p['anim']=='Relax' for p in points)<3:
        raise ValueError(f'{room}: insufficient floor space')
    scene = dict(style='outdoor' if room=='upper_deck' else 'indoor',
                 floorTexture=url(chosen), props=props, waypoints=points, lighting=room_lighting(room, props))
    return scene, assets


def usage_report(plans):
    usage = defaultdict(Counter)
    textures, floors = Counter(), Counter()
    parts = details = 0
    for path, _, scene, _ in plans:
        room = path.parent.name
        floors[Path(scene['floorTexture']).name] += 1
        for prop in scene['props']:
            details += int('surface' in prop)
            usage[Path(prop['objUrl']).name][room] += 1
            for mesh in [prop, *prop.get('parts', [])]:
                textures[Path(mesh['textureUrl']).name] += 1
                parts += 1
    counts = dict(rooms=len(plans), placements=sum(sum(v.values()) for v in usage.values()),
                  meshes=parts, decorations=details, primaryModels=len(usage), furnitureTextures=len(textures),
                  floors=len(floors))
    return dict(counts=counts, modelsByRoom=usage, textureUses=textures, floorUses=floors)


def asset_bytes(asset):
    return asset if isinstance(asset, bytes) else asset.read_bytes()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--catalog-dir',type=Path,default=ROOT.parent/'akresource')
    scope = parser.add_mutually_exclusive_group()
    scope.add_argument('--location')
    scope.add_argument('--all',action='store_true')
    parser.add_argument('--report',type=Path,help='Save asset and room counts as JSON')
    mode = parser.add_mutually_exclusive_group()
    for flag in ('dry-run','validate','analyze'):
        mode.add_argument('--'+flag,action='store_true')
    args = parser.parse_args()
    catalog,summary = [json.loads((args.catalog_dir/f'furniture_catalog{suffix}.json').read_text('utf8'))
                       for suffix in ('','_summary')]
    if summary['stats'] != catalog['stats']:
        parser.error('Catalog summary is stale')
    source = Path(catalog['sourceRoot'])
    index = build_index(catalog, ROOT/'data/roam3d-index.json')
    models = {m['id']: m for m in index}
    selector = Selector(index)
    used_floors = Counter()
    files = sorted(LOCATIONS.glob('*/location.json'))
    if args.location and args.location not in {p.parent.name for p in files}:
        parser.error('Unknown location')
    if not files or not (args.location or args.all or args.validate or args.analyze):
        parser.error('Choose --all or a valid --location')
    sheet = Image.new('RGB',(1200,200*math.ceil(len(files)/4)))
    plans, errors = [], []
    for i,path in enumerate(files):
        data = json.loads(path.read_text('utf8'))
        room = path.parent.name
        with Image.open(path.parent/data['background']) as bg:
            bg.thumbnail((298,175))
            reference = palette(bg)
            sheet.paste(bg,(i%4*300,i//4*200))
            ImageDraw.Draw(sheet).text((i%4*300,i//4*200+175),room)
        if args.analyze:
            continue
        try:
            scene, assets = generate(room,data.get('scene3d'),selector,models,catalog['floors'],source,
                                     reference,used_floors)
            # Keep reuse penalties stable when writing one room.
            if args.location and args.location != room:
                continue
            if args.validate and data.get('scene3d') != scene:
                raise ValueError(f'{room}: stale scene')
            for ref in scene_urls(scene):
                dest = path.parent/'props'/Path(ref).name
                src = assets.get(dest.name)
                if dest.exists():
                    if src and dest.read_bytes()!=asset_bytes(src):
                        raise ValueError(f'Conflicting asset {dest}')
                elif args.validate or not src:
                    raise ValueError(f'Missing {dest}')
            print(room, len(scene['props']), 'props, details:',
                  ', '.join(p['id'][6:] for p in scene['props'] if 'surface' in p))
            plans.append((path,data,scene,assets))
        except (ValueError,KeyError) as exc:
            errors.append(f'{room}: {exc}')
    if errors:
        raise SystemExit('\n'.join(errors))
    if args.analyze:
        sheet.save('roam3d-references.jpg')
        return
    report = usage_report(plans)
    print(json.dumps(report['counts']))
    if args.report:
        args.report.write_text(json.dumps(report, indent=2, sort_keys=True)+'\n', 'utf8')
    if not args.dry_run and not args.validate:
        for path,data,scene,assets in plans:
            folder = path.parent/'props'
            folder.mkdir(exist_ok=True)
            for name,src in assets.items():
                if not (folder/name).exists():
                    (folder/name).write_bytes(asset_bytes(src))
            if data.get('scene3d') != scene:
                data['scene3d'] = scene
                temp = path.with_suffix('.json.tmp')
                temp.write_text(json.dumps(data,indent=2,ensure_ascii=False)+'\n','utf8')
                temp.replace(path)


if __name__ == '__main__':
    main()
