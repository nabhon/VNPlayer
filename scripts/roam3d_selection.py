"""Semantic and spatial matching for the reviewed room blueprints."""
import re
from collections import Counter
from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image

# Theme priority, then compatible floor families in addition to the blueprint floor.
PALETTES = {
    'bar': ('beerhouse artdeco nightview carnival cafe bolivar', 'artdeco bookshop scarMarket'),
    'bridge': ('carnival cabin videostudio vcwarroom closureroom', 'vcWarRoom closureRoom s2'),
    'canteen': ('rhodeskitchen kitchen cafe restaurant pizzeria', 'rhodesKitchen restaurant kfc'),
    'command_corridor': ('cabin office rhinelab receptionroom idealcity', 'dormW perfumer fNearl'),
    'doctor_office': ('ikeabw_ikea office kaltsroom rhinelab', 's2 specimen'),
    'doctor_quarters': ('furnim_basicroom kaltsroom bssafehouse office ikeabw_ikea', 'vcWarRoom basicRoom'),
    'dorm_corridor': ('shuttle trainstation shiproom airship cabin', 'shuttle s2 closureRoom'),
    'engineering': ('elite closureroom bssafehouse safetyzone warehouse ikeabw_ikea', 'elite shuttle s2'),
    'greenhouse': ('citizengarden idealcity minosmed molkitchen bolivar activity cafe college gardenfantasy', 'wooden winterHouse cafe'),
    'living_room': ('elitelounge vcwarroom videostudio furnim_basicroom office', 'basicRoom kaltsroom'),
    'lounge': ('tradelounge kaltsroom office rhinelab', 'niansroom s2 tradeLounge'),
    'lower_corridor': ('airship vcwarroom shuttle shiproom', 's2 specimen vcWarRoom'),
    'lower_deck': ('safetyzone warehouse elite shiproom shuttle', 'shuttle prison warehouse'),
    'main_corridor': ('closureroom shuttle observation vcwarroom', 'basicRoom vcWarRoom'),
    'medical_center': ('icu rhinelab kaltsroom minosmed', 'perfumer dormW'),
    'meeting_lounge': ('fnearl bauhaus bolivar cafe restaurant tradelounge', 'kfc beerhouse activity'),
    'prts_comms': ('closureroom videostudio shuttle rhinelab', 'closureRoom shuttle s2'),
    'training_room': ('boxing dormw idealcity office', 'rhodesKitchen elite dormW'),
    'upper_deck': ('airship dropn001 vcwarroom shuttle', 'kitchen perfumer elite'),
    'warehouse': ('warehouse shiproom trainstation penguin', 'specimen shuttle vcwarroom'),
}

# Match the object name only. A theme like "boxing" isn't itself a box.
# Width/height/depth ranges are world units, before rotation.
ROLES = {
    'sofa': ('sofa|couch|bench', (1.55,3.3), (.35,1.4), (.42,1.35)),
    'chair': ('chair|stool', (.35,1.05), (.4,1.4), (.35,1.05)),
    'desk': ('desk|settable|^table$|diningtable|workbench', (1.1,2.6), (.6,1.6), (.5,1.4)),
    'counter': ('worktop|stove|counter|^table$|bar$', (2.6,4.7), (.7,2), (.4,1.5)),
    'coffee': ('coffeetable|lowtable|teatable', (1,2.4), (.25,.94), (.4,1.05)),
    'night': ('nightstand|cabinet|sidetable|storagebox', (.3,.95), (.3,.95), (.3,.9)),
    'rug': ('carpet|rug', (2,3.8), (0,.06), (1.35,3.4)),
    'books': ('bookshelf|bookcase|shelf|cupboard|cabinet', (1.6,3.3), (1,3.4), (.3,1.2)),
    'plant': ('plant$|bonsai|potted|flowerpot', (.35,1.2), (.65,2.2), (.27,1.2)),
    'cactus': ('plant$|bonsai|flowerpot|cactus', (.3,1), (.4,1.55), (.2,1)),
    'grow': ('plantshelf|pottedplant2|cultivationroom|^plant$|spicesplant', (1.3,2.5), (.45,3), (.24,1.7)),
    'control': ('console|officedesk', (2,2.8), (1.1,2), (.45,1.3)),
    'display': ('display|monitor|^stand$', (.5,2.55), (.9,1.9), (.16,1)),
    'labdesk': ('officedesk|^desk$|doctable', (2.5,4.6), (.9,2), (.45,1.5)),
    'equipment': ('sawingmachine|trolley|roboticarm|workbench', (.75,2), (1,2.5), (.6,2)),
    'rack': ('storageshelf|shelf|cabinet|locker|^rack$', (.65,2.5), (1.2,3.5), (.4,1.5)),
    'crate': ('^box(es)?$|ironbox|container|toolbox|storagebox|decklocker|materialbox|barrel', (.45,2.1), (.36,1.55), (.4,1.65)),
    'console': ('control|console|monitor|equipmentdesk|workbench|incubator|printer|accesscontrol', (.4,1.9), (.85,2.8), (.3,1.7)),
    'workstation': ('computerdesk|equipmentdesk|workbench|roboticarm|monitor|console|incubator', (.8,2.3), (1.2,3), (.5,1.8)),
    'server': ('incubator|collectioncabinet|metercabinet|oxygentank|generator', (.55,1.7), (.95,3), (.45,1.8)),
    'radio': ('transmitter|generator|accesscontrol|floorlamp|projector|printer|telephone|pushrod|sample$', (.34,1.4), (.4,1.85), (.24,1.15)),
    'water': ('waterdispenser|vendingmachine|airpurifier|fridge|coffeemachine|oven', (.3,1.8), (.8,3.5), (.3,1.3)),
    'cart': ('trolley|cart$|deliverycar|roboticarmvehicle', (.5,1.8), (.5,1.6), (.38,1.3)),
    'bed': ('^bed$', (1.2,2.1), (.5,2), (1.7,2.8)),
    'wine': ('winerack', (.5,1), (1,2), (.25,.9)),
    'bar': ('cashierdesk|^bar$', (2.8,4.4), (.9,1.6), (.6,1.2)),
    'patient': ('^bed$', (2,2.7), (.7,1.4), (.9,1.5)),
    'monitor': ('ventilator|^stand$', (.5,1.2), (.8,1.75), (.4,1)),
    'reactor': ('device|sawingmachine|roboticarm', (1,3), (1.3,3.6), (.6,2.8)),
    'bag': ('punchbag', (.45,1.6), (1,2.6), (.4,1.1)),
    'scope': ('telescope', (.45,1.6), (.8,2.2), (.4,2)),
}
VARIED = {'plant', 'cactus', 'grow', 'crate', 'radio', 'cart', 'water', 'workstation', 'bag', 'equipment'}
EXCLUDE = re.compile('ceiling|shadow|hanging|wall|weapon|workbenchchair|floorlight|poster|statuebox')


def palette(image, floor=False):
    # Ground plane near the bottom of a background, or the usable atlas strip.
    w, h = image.size
    crop = image.crop((int(.08*w), int((.72 if floor else .68)*h), int(.92*w), int(.97*h)))
    rgb = np.array(crop.convert('RGB').resize((48,16)), dtype=float)
    return np.median(rgb.reshape(-1,3), axis=0)


@lru_cache(None)
def floor_palette(path):
    with Image.open(path) as image:
        return palette(image, True)


def select_floor(room, primary, floors, reference, root, used):
    choices = [primary.lower()] + PALETTES[room][1].lower().split()
    target = np.clip(reference.mean()*1.15, 60, 206)
    candidates = []
    for f in floors:
        family = f['id'].lower()[3:].rsplit('_floor_', 1)[0]
        if family not in choices:
            continue
        color = floor_palette(root / f['path'])
        tint_error = np.linalg.norm((color-color.mean()) - (reference-reference.mean()))
        score = abs(color.mean()-target)*.48 + tint_error + 13*choices.index(family)
        score += 70*used[Path(f['path']).name]
        candidates.append((score, f['path']))
    if not candidates:
        raise ValueError(f'No compatible floors for {room}')
    return min(candidates)[1]


class Selector:
    def __init__(self, models):
        self.usage = Counter()
        self.pool = {}
        for role, (pattern, *ranges) in ROLES.items():
            matches = []
            for model in models:
                label = re.sub(r'^furnim?_[^_]+_|_\d+$', '', model['id'])
                if role in ('plant','cactus') and model['theme'] in {
                    'rhinelab','specimen','cultureroom','amuselounge','shuttle',
                }:
                    continue
                if EXCLUDE.search(label) or not re.search(pattern, label):
                    continue
                if all(lo <= v <= hi for v,(lo,hi) in zip(model['size'],ranges)):
                    matches.append(model)
            self.pool[role] = matches

    def ranked(self, room, role, local):
        preferred = PALETTES[room][0].split()
        fallback = {
            'crate': 'act17d0 vcwarroom shuttle warehouse airship office',
            'desk': 'ikeabw_ikea shuttle dormw',
            'chair': 'office ikeabw_ikea kaltsroom rhinelab',
            'plant': 'office knights cafe laundry bolivar',
            'cactus': 'chen teahouse cafe kitchen',
            'rack': 'warehouse shuttle closureroom',
            'radio': 'dropn001 observation office',
            'night': 'ikeabw_ikea office',
            'water': 'office arcadehall',
            'rug': 'bssafehouse ikeabw_ikea tradelounge',
            'coffee': 'ikeabw_ikea tradelounge fnearl beach',
            'sofa': 'furnim_basicroom tradelounge ikeabw_ikea',
            'server': 'shuttle observation',
        }.get(role, '').split()
        def score(model):
            theme, key = model['theme'], model['id']
            rank = preferred.index(theme) if theme in preferred else (
                9 + fallback.index(theme) if theme in fallback else 60)
            if role == 'desk' and '_table_' in key and room != 'canteen':
                rank += 9
            if role == 'crate' and max(model['size'][::2]) > 1:
                rank += 3
            penalty = self.usage[key] * (.35 if rank == 0 else 1.5 if theme in preferred else 3)
            # Keep matching dining sets, vary plants and cargo in small groups.
            if role in VARIED:
                penalty += min(10, 3 * local[key])
            elif local[key]:
                penalty -= 20
            return rank + penalty, key
        return sorted(self.pool[role], key=score)


@lru_cache(None)
def exact_size(root, parts, scale):
    # Three.Box3 transforms the local geometry bounding box for each part.
    from build_furniture_catalog import parse_obj_bounds
    corners = []
    for obj, transform in parts:
        _, low, high = parse_obj_bounds(root / obj)
        center = (np.array(low) + high) / 2
        extent = np.array(high) - center
        if transform:
            mat = np.array(transform).reshape(4,4).T
            center = (mat @ np.append(center,1))[:3]
            extent = np.abs(mat[:3,:3]) @ extent
        corners.extend([center-extent, center+extent])
    return tuple(float(x) for x in np.ptp(corners,axis=0)*scale)


def measure(root, model):
    parts = tuple((p['obj'], tuple(p.get('matrix', []))) for p in model['parts'])
    return exact_size(root, parts, model['scale'])
