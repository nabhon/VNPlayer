"""Run with python -m unittest discover -s scripts -p test_roam3d.py."""
import json
import math
import tempfile
import unittest
from collections import Counter
from pathlib import Path

import numpy as np
from PIL import Image

from generate_roam3d import navigation, scene_urls, usage_report
from roam3d_catalog import bundle_models
from roam3d_surfaces import Surfaces, parent_geometry, world_position
from roam3d_decorations import ROOM_DETAILS
from roam3d_selection import Selector, measure, select_floor


class SurfaceTests(unittest.TestCase):
    @staticmethod
    def quad(left, right, y):
        return [[(left,y,-.5), (right,y,-.5), (right,y,.5)],
                [(left,y,-.5), (right,y,.5), (left,y,.5)]]

    def test_clearance_and_reservation(self):
        # A raised screen splits a desk into two usable regions.
        surface = Surfaces(np.array(self.quad(-.6,.6,.7) + self.quad(-.1,.1,1.2)))
        self.assertIsNone(surface.place(.7, .5))
        self.assertIsNone(surface.place(.38, .84, max_shift=.15))
        left = surface.place(.38, .84, (-.2,0))
        right = surface.place(.38, .84, (-.2,0))
        self.assertLess(left[0], -.29)
        self.assertGreater(right[0], .29)
        self.assertEqual(left[1], .7)
        self.assertIsNone(surface.place(.38, .84))

    def test_no_support_over_gaps_or_slopes(self):
        gap = self.quad(-.5,-.05,.5) + self.quad(.05,.5,.5)
        self.assertIsNone(Surfaces(np.array(gap)).place(.5,.4))
        ramp = np.array(self.quad(-.5,.5,.5))
        ramp[:,:,1] += ramp[:,:,0] * .3
        self.assertIsNone(Surfaces(ramp).place(.2,.2))

    def test_transformed_prefab_and_parent_rotation(self):
        with tempfile.TemporaryDirectory() as folder:
            path = Path(folder)/'top.obj'
            path.write_text('v -1 0 -1\nv 1 0 -1\nv 1 0 1\nv -1 0 1\nf 1 2 3 4\n')
            matrix = np.eye(4)
            matrix[1,3] = 1.5
            prop = dict(objUrl='top.obj', scale=.5, rotY=-math.pi/2, x=-3, y=.2, z=1,
                        parts=[dict(objUrl='top.obj', matrix=matrix.T.flatten().tolist())])
            surface = Surfaces(parent_geometry(prop, lambda _: path))
            self.assertEqual(surface.place(.3,.3)[1], .75)
            self.assertEqual(world_position(prop, (.1,.75,-.25)), dict(x=-2.75,y=.951,z=1.1))

    def test_shared_dorm_assets_and_navigation(self):
        root = Path(__file__).resolve().parents[1]/'data'
        room = json.loads((root/'defaults/private_room.json').read_text('utf8'))
        self.assertTrue((root/'defaults'/room['background']).is_file())
        scene = room['scene3d']

        def resolve(url):
            self.assertTrue(url.startswith('/assets/defaults/props/'))
            return root/url.removeprefix('/assets/')

        for url in scene_urls(scene):
            self.assertTrue(resolve(url).is_file(), url)
        boxes = []
        props = {p['id']: p for p in scene['props']}
        for prop in props.values():
            if 'surface' in prop:
                self.assertIn(prop['surface']['parentId'], props)
                continue
            faces = parent_geometry(prop, resolve)
            w, h, d = np.ptp(faces.reshape(-1,3), axis=0)
            if abs(math.sin(prop.get('rotY', 0))) > .5:
                w, d = d, w
            x, z = prop['x'], prop['z']
            self.assertLessEqual(max(abs(x)+w/2, abs(z)+d/2), 5.7)
            if h >= .08:
                for a,b,u,v in boxes:
                    self.assertTrue(abs(x-a) >= w/2+u or abs(z-b) >= d/2+v, prop['id'])
                boxes.append((x,z,w/2,d/2))
        reachable = navigation(boxes)
        self.assertEqual({p['anim'] for p in scene['waypoints']}, {'Sleep', 'Sit', 'Relax'})
        for point in scene['waypoints']:
            if point['anim'] == 'Sleep':
                bed = props['bed']
                top = Surfaces(parent_geometry(bed, resolve)).place(.3, .28)
                self.assertIsNotNone(top)
                self.assertAlmostEqual(point['y'], top[1], delta=.01)
                self.assertLess(math.hypot(point['x']-bed['x'], point['z']-bed['z']), .4)
            else:
                self.assertTrue(reachable(point['x'], point['z'], point['anim']=='Sit'), point['id'])

    def test_shipped_details_fit_and_obey_budget(self):
        root = Path(__file__).resolve().parents[1]/'data'/'locations'
        for room in ROOM_DETAILS:
            with self.subTest(room=room):
                folder = root/room
                props = json.loads((folder/'location.json').read_text('utf8'))['scene3d']['props']
                parents = {p['id']: p for p in props if 'surface' not in p}
                details = [p for p in props if 'surface' in p]
                self.assertTrue(details)
                self.assertEqual(len(set(p['id'] for p in props)), len(props))
                self.assertLessEqual(sum(1+len(p.get('parts', [])) for p in details), 10)
                surfaces = {}
                def resolve(url):
                    return folder/'props'/Path(url).name
                for item in details:
                    mount = item['surface']
                    key = mount['parentId']
                    parent = parents[key]
                    if key not in surfaces:
                        surfaces[key] = Surfaces(parent_geometry(parent, resolve))
                    self.assertEqual(item['rotY'], parent.get('rotY', 0))
                    mesh = parent_geometry(item, resolve)
                    w, _, d = np.ptp(mesh.reshape(-1,3), axis=0)
                    local = surfaces[key].place(w, d, (mount['offsetX'], mount['offsetZ']))
                    self.assertIsNotNone(local, item['id'])
                    for axis, value in world_position(parent, local).items():
                        self.assertAlmostEqual(item[axis], value, places=4, msg=item['id'])
                    for part in [item, *item.get('parts', [])]:
                        with Image.open(resolve(part['textureUrl'])) as texture:
                            self.assertLessEqual(max(texture.size), 256)


class PipelineTests(unittest.TestCase):
    def test_prefab_material_and_hierarchy(self):
        def link(key):
            return {'m_PathID': key}

        def node(owner, scale, children):
            return dict(m_GameObject=link(owner), m_Children=children,
                        m_LocalRotation=dict(x=0, y=0, z=0, w=1),
                        m_LocalPosition=dict(x=2, y=0, z=0),
                        m_LocalScale=dict(x=scale, y=scale, z=scale))

        objects = {
            1: dict(m_Container=[['stand.prefab', dict(asset=link(2))]]),
            2: dict(m_Component=[dict(component=link(3))]),
            3: node(2, .01, [link(4)]),
            4: node(5, 1, []),
            5: dict(m_Component=[dict(component=link(i)) for i in (4, 6, 7)]),
            6: dict(m_Mesh=link(8)),
            7: dict(m_Materials=[link(9)]),
            8: dict(m_Name='holder', m_SubMeshes=[{}], m_LocalAABB=dict(
                m_Center=dict(x=0,y=0,z=0), m_Extent=dict(x=100,y=150,z=100))),
            9: dict(m_Name='mat_cutout', m_SavedProperties=dict(
                m_TexEnvs=[['_MainTex', dict(m_Texture=link(10))]])),
            10: dict(m_Name='leaf'),
        }
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            tree = root/'TT.json'
            tree.write_text(json.dumps(dict(bundle=objects)))
            (root/'holder.obj').write_text('v -100 -150 -100\nv 100 150 100\n')
            assets = {(root.name,'holder'): dict(objPath='holder.obj', textures=['pot.png','leaf.png'])}
            model, = bundle_models(tree, assets, Counter())
            mesh, = model['parts']
            self.assertEqual(mesh['texture'], 'leaf.png')
            self.assertTrue(mesh['cutout'])
            self.assertAlmostEqual(mesh['matrix'][12], -2.02)
            np.testing.assert_allclose(measure(root, model), [.68,1.02,.68])

    def test_floor_family_and_reuse(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            options = []
            for family, value in [('icu',100), ('perfumer',102), ('beerhouse',101)]:
                name = f'TX_{family}_floor_01'
                Image.new('RGB',(50,50),(value,)*3).save(root/(name+'.png'))
                options.append(dict(id=name,path=name+'.png'))
            used = Counter({'TX_icu_floor_01.png':1})
            result = select_floor('medical_center','icu',options,np.array([100]*3),root,used)
            self.assertEqual(result, 'TX_perfumer_floor_01.png')

    def test_role_matching_ignores_theme_tokens(self):
        selector = Selector([dict(id='furni_boxing_stool_01', theme='boxing', size=[.6,.5,.5])])
        self.assertEqual(selector.pool['crate'], [])
        self.assertEqual(len(selector.pool['chair']), 1)

    def test_path_around_furniture_and_blocked_seat(self):
        reachable = navigation([(2,0,.35,5.7)])
        self.assertTrue(reachable(0,3))
        self.assertFalse(reachable(4,0))
        self.assertFalse(reachable(2,0))
        self.assertTrue(reachable(1.6,0,True))

    def test_parts_count_once_per_placement(self):
        part = dict(objUrl='leaves.obj',textureUrl='leaf.png')
        prop = dict(objUrl='pot.obj',textureUrl='base.png',parts=[part])
        scene = dict(props=[prop,prop],floorTexture='tile.png')
        self.assertIn('leaf.png', list(scene_urls(scene)))
        report = usage_report([(Path('room/location.json'),{},scene,{})])
        self.assertEqual(report['counts']['primaryModels'],1)
        self.assertEqual(report['counts']['meshes'],4)
        self.assertEqual(report['counts']['placements'],2)


if __name__ == '__main__':
    unittest.main()
