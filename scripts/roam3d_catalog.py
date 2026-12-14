"""Join the extracted Unity object graph to the furniture catalog."""
import hashlib
import json
from collections import Counter
from pathlib import Path

import numpy as np


def transform(node):
    x, y, z, w = (node['m_LocalRotation'][k] for k in 'xyzw')
    matrix = np.eye(4)
    matrix[:3, :3] = [
        [1-2*y*y-2*z*z, 2*x*y-2*z*w, 2*x*z+2*y*w],
        [2*x*y+2*z*w, 1-2*x*x-2*z*z, 2*y*z-2*x*w],
        [2*x*z-2*y*w, 2*y*z+2*x*w, 1-2*x*x-2*y*y],
    ]
    matrix[:3, :3] *= [node['m_LocalScale'][k] for k in 'xyz']
    matrix[:3, 3] = [node['m_LocalPosition'][k] for k in 'xyz']
    return matrix


def bundle_models(path, catalog, skipped):
    # Binary fields in the type tree aren't always valid UTF-8.
    objects = next(iter(json.loads(path.read_text('utf8', 'replace'), strict=False).values()))
    theme = path.parent.name
    flip = np.diag([-1, 1, 1, 1])  # OBJ exporter reflects Unity X.

    def resolve(link):
        if link.get('m_FileID', 0):
            return {}
        return objects.get(str(link.get('m_PathID')), {})

    def visit(go, parent, parts, bounds):
        if not go.get('m_IsActive', True):
            return
        components = [resolve(e['component']) for e in go.get('m_Component', [])]
        node = next((v for v in components if 'm_LocalPosition' in v), None)
        if not node:
            return
        matrix = parent @ transform(node)
        for child in node['m_Children']:
            visit(resolve(resolve(child).get('m_GameObject', {})), matrix, parts, bounds)
        mesh = next((resolve(v['m_Mesh']) for v in components if 'm_Mesh' in v), {})
        name = mesh.get('m_Name', '')
        if not name or any(k in name.lower() for k in ('shadow', 'glow', 'lightcone')):
            return
        render = next((v for v in components if 'm_Materials' in v), {})
        if not render.get('m_Enabled', True) or not render.get('m_Materials'):
            return
        material = resolve(render['m_Materials'][0])
        maps = dict(material.get('m_SavedProperties', {}).get('m_TexEnvs', []))
        tex = resolve(maps.get('_MainTex', {}).get('m_Texture', {})).get('m_Name', '')
        if tex.lower().startswith(('tx_shadow', 'tx_light_')) or not material:
            return
        model = catalog.get((theme, name.lower()))
        if not model or len(mesh.get('m_SubMeshes', [])) != 1:
            raise ValueError('missing or ambiguous mesh')
        texture = next((t for t in model['textures'] if Path(t).stem.lower() == tex.lower()), None)
        if not texture:
            raise ValueError('missing main texture')
        part = dict(obj=model['objPath'], texture=texture)
        if 'cutout' in material['m_Name'].lower():
            part['cutout'] = True
        local = flip @ matrix @ flip
        if not np.allclose(local, np.eye(4), atol=1e-6):
            part['matrix'] = local.T.round(8).flatten().tolist()
        parts.append(part)
        box = mesh['m_LocalAABB']
        center, extent = (np.array([box[key][a] for a in 'xyz']) for key in ('m_Center', 'm_Extent'))
        center = (flip @ matrix @ np.append(center, 1))[:3]
        extent = np.abs(matrix[:3, :3]) @ extent
        bounds.extend([center - extent, center + extent])

    for entry in objects.values():
        for key, link in entry.get('m_Container', []):
            if not key.endswith('.prefab'):
                continue
            parts, bounds = [], []
            try:
                visit(resolve(link['asset']), np.eye(4), parts, bounds)
            except ValueError as exc:
                skipped[str(exc)] += 1
                continue
            if not parts:
                skipped['no textured mesh'] += 1
                continue
            size = np.ptp(bounds, axis=0) * .34
            yield dict(id=Path(key).stem.lower(), theme=theme.removeprefix('furni_'),
                       parts=parts, size=size.round(4).tolist(), scale=.34)


def build_index(catalog, cache):
    root = Path(catalog['sourceRoot'])
    bundles = sorted((root / 'prefabs/furnitures').glob('*/TT*.json'))
    if not bundles:
        raise FileNotFoundError('No prefab type trees found in ' + str(root))
    digest = hashlib.sha256(Path(__file__).read_bytes())
    digest.update(json.dumps(catalog).encode())
    for path in bundles:
        digest.update(str((path.name, path.stat().st_mtime_ns, path.stat().st_size)).encode())
    if cache.exists():
        saved = json.loads(cache.read_text('utf8'))
        if saved['digest'] == digest.hexdigest():
            return saved['models']
    models, skipped = [], Counter()
    lookup = {(p['theme'], Path(p['objPath']).stem.lower()): p for p in catalog['props']}
    for path in bundles:
        models.extend(bundle_models(path, lookup, skipped))
    # The older IKEA standalone meshes do not have prefab material links.
    for p in catalog['props']:
        if p['objPath'].startswith('arts/models/') and p['textures']:
            atlas = next((t for t in p['textures'] if t.endswith('_01.png')), None)
            if atlas:
                models.append(dict(id=p['id'].lower(), theme=p['theme'], scale=34,
                                   size=[p['size'][k]*34/catalog['defaultScale'] for k in 'whd'],
                                   parts=[dict(obj=p['objPath'], texture=atlas)]))
    print(f'Indexed {len(models)} models. Skipped {dict(skipped)}')
    cache.parent.mkdir(exist_ok=True, parents=True)
    cache.write_text(json.dumps(dict(digest=digest.hexdigest(), models=models)), 'utf8')
    return models
