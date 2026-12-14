"""Run with python -m unittest discover -s scripts -p test_roam3d.py."""
import json
import tempfile
import unittest
from collections import Counter
from pathlib import Path

import numpy as np
from PIL import Image

from generate_roam3d import navigation, scene_urls, usage_report
from roam3d_catalog import bundle_models
from roam3d_selection import Selector, measure, select_floor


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
