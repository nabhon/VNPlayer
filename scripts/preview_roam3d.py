"""Build a local, self-contained Three.js contact sheet with Bun."""
import argparse
import base64
import json
import re
import subprocess
from pathlib import Path

from generate_roam3d import LOCATIONS, ROOT, scene_urls
from roam3d_catalog import build_index


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--catalog-dir', type=Path, default=ROOT.parent/'akresource')
    parser.add_argument('--output', type=Path, default=ROOT/'data/roam3d-preview.html')
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument('--models', help='Case-insensitive regex on theme or prefab id')
    mode.add_argument('--details', nargs='*', metavar='ROOM',
                      help='Close-ups of decorated surfaces in selected rooms (default all)')
    mode.add_argument('--dorm', action='store_true', help='Preview the shared private room at all four times')
    mode.add_argument('--floors', action='store_true')
    parser.add_argument('--page', type=int, default=1, help='Model results, 60 at a time')
    parser.add_argument('--lighting', nargs='+', metavar='ROOM', help='Compare four periods per room')
    args = parser.parse_args()
    files, rows = {}, []

    def add(path):
        key = str(path)
        if key not in files:
            mime = 'text/plain' if path.suffix == '.obj' else 'image/png'
            files[key] = f'data:{mime};base64,' + base64.b64encode(path.read_bytes()).decode()
        return key

    if args.models or args.floors:
        catalog = json.loads((args.catalog_dir/'furniture_catalog.json').read_text('utf8'))
        root = Path(catalog['sourceRoot'])
        if args.models:
            index = build_index(catalog, ROOT/'data/roam3d-index.json')
            matches = [m for m in index if re.search(args.models, m['theme']+' '+m['id'], re.I)]
            start = (args.page-1)*60
            print(len(matches), 'matches, showing page', args.page)
            for model in matches[start:start+60]:
                parts = []
                for p in model['parts']:
                    part = dict(objUrl=add(root/p['obj']), textureUrl=add(root/p['texture']))
                    part.update({k:p[k] for k in ('cutout','matrix') if k in p})
                    parts.append(part)
                prop = dict(**parts[0], x=0, z=0, scale=model['scale'], rotY=3.1416, parts=parts[1:])
                rows.append(dict(label=model['id'], props=[prop], size=model['size']))
        else:
            for floor in catalog['floors']:
                rows.append(dict(label=floor['id'], floorTexture=add(root/floor['path']), props=[]))
    else:
        paths = [ROOT/'data/defaults/private_room.json'] if args.dorm else sorted(LOCATIONS.glob('*/location.json'))
        for path in paths:
            if args.details and path.parent.name not in args.details:
                continue
            if args.lighting and path.parent.name not in args.lighting:
                continue
            location = json.loads(path.read_text('utf8'))
            scene = location['scene3d']
            for url in scene_urls(scene):
                src = path.parent/'props'/Path(url).name
                files.setdefault(src.name, src)
            if args.details is not None:
                groups = {}
                for prop in scene['props']:
                    if 'surface' in prop:
                        groups.setdefault(prop['surface']['parentId'], []).append(prop)
                for parent in scene['props']:
                    if parent['id'] in groups:
                        items = groups[parent['id']]
                        rows.append(dict(label=path.parent.name + ' / ' + parent['id'],
                                         props=[parent, *items], detail=True))
                continue
            background = path.parent/location['background']
            files[background.name] = background
            for period in (['morning','afternoon','evening','night'] if args.lighting or args.dorm else ['afternoon']):
                rows.append(dict(label='Private room' if args.dorm else path.parent.name, period=period, background=background.name,
                                 environment=location.get('environment'), **scene))
        # Deduplicate repeated assets across rooms.
        for key, path in list(files.items()):
            files[key] = files.pop(add(path))

    if not rows:
        parser.error('No results on this page')
    bundle = subprocess.check_output(['bun', 'build', 'client/scripts/roam3d-preview.ts',
                                      '--minify', '--production'], cwd=ROOT).decode()
    bundle = bundle.replace('</script', r'<\/script')
    data = json.dumps(dict(rows=rows, files=files)).replace('<', r'\u003c')
    args.output.write_text("""<!doctype html><meta charset="utf-8">
<title>Roam 3D • Asset review</title>
<style>
body{background:#101722;color:#d8e9fa;font:13px system-ui;margin:0}
main{display:grid;grid-template-columns:repeat(4,1fr)}
figure{margin:0;text-align:center;min-width:0;border:1px solid #1c2836}
canvas{display:block;width:100%}figcaption{padding:0 0 8px;overflow-wrap:anywhere}
.room{position:relative;overflow:hidden;--room-blur:.3125vw}
.room .absolute{position:absolute;inset:0}.room img{width:100%;height:100%;object-fit:cover}
.room canvas{position:relative}
</style><main></main><script>window.preview=""" + data + ';</script><script>' +
                           bundle + '</script>', 'utf8')
    print(args.output)


if __name__ == '__main__':
    main()
