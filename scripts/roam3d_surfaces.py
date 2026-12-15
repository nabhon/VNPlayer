"""Offline tabletop fitting in the same local coordinates as furnitureLoader."""
from functools import lru_cache
import math

import numpy as np
from PIL import Image, ImageDraw

STEP = .015
MARGIN = .022


@lru_cache(maxsize=160)
def triangles(path, matrix):
    vertices, faces = [], []
    with path.open(encoding='utf8') as obj:
        for line in obj:
            if line.startswith('v '):
                vertices.append([float(x) for x in line.split()[1:4]])
            elif line.startswith('f '):
                ids = [int(token.split('/')[0]) for token in line.split()[1:]]
                ids = [i-1 if i > 0 else len(vertices)+i for i in ids]
                faces.extend((ids[0], a, b) for a,b in zip(ids[1:], ids[2:]))
    if not faces:
        raise ValueError(f'No triangles in {path}')
    v = np.array(vertices)
    center = (v.max(axis=0) + v.min(axis=0)) / 2
    extent = v.max(axis=0) - center
    if matrix:
        m = np.array(matrix).reshape(4, 4).T
        v = v @ m[:3,:3].T + m[:3,3]
        center = m[:3,:3] @ center + m[:3,3]
        extent = np.abs(m[:3,:3]) @ extent
    return v[faces], center-extent, center+extent


def parent_geometry(prop, resolve):
    parts = [triangles(resolve(p['objUrl']), tuple(p.get('matrix', [])))
             for p in [prop, *prop.get('parts', [])]]
    faces, lows, highs = zip(*parts)
    low = np.min(lows, axis=0)
    pivot = (low + np.max(highs, axis=0)) / 2
    pivot[1] = low[1]
    return (np.concatenate(faces) - pivot) * prop['scale']


class Surfaces:
    """Conservative top view. Slopes, vertical faces and raised detail block lower planes."""
    def __init__(self, faces):
        self.origin = faces[:,:,[0,2]].min(axis=(0,1))
        size = np.ceil(np.ptp(faces[:,:,[0,2]], axis=(0,1))/STEP).astype(int) + 1
        height = Image.new('F', tuple(size), -1)
        draw = ImageDraw.Draw(height)
        projected = np.rint((faces[:,:,[0,2]] - self.origin)/STEP).astype(int)
        # Paint back to front by highest vertex, even for thin vertical geometry.
        top = faces[:,:,1].max(axis=1)
        flat = np.ptp(faces[:,:,1], axis=1) < .002
        for i in np.argsort(top, kind='stable'):
            draw.polygon(projected[i].flatten().tolist(),
                         fill=float(round(top[i], 3)) if flat[i] else -1.)
        self.height = np.asarray(height).copy()
        self.size = size

    def place(self, width, depth, offset=(0, 0), limits=(.22, 1.8), max_shift=math.inf):
        """Find a fully supported footprint nearest the requested local X/Z."""
        rx, rz = np.ceil((np.array([width, depth])/2 + MARGIN)/STEP).astype(int)
        w, d = 2*rx+1, 2*rz+1
        if w > self.size[0] or d > self.size[1]:
            return None
        # Integral images let us test every footprint without scanning its interior.
        best = None
        levels, counts = np.unique(self.height, return_counts=True)
        for y, count in zip(levels, counts):
            if count < w*d or not limits[0] <= y <= limits[1]:
                continue
            sums = np.pad(self.height == y, ((1,0),(1,0))).cumsum(0).cumsum(1)
            area = sums[d:,w:] - sums[:-d,w:] - sums[d:,:-w] + sums[:-d,:-w]
            z, x = np.nonzero(area == w*d)
            if not len(x):
                continue
            dx = self.origin[0] + (x+rx)*STEP - offset[0]
            dz = self.origin[1] + (z+rz)*STEP - offset[1]
            score = dx*dx + dz*dz
            i = score.argmin()
            candidate = (score[i], x[i], z[i], float(y))
            if best is None or candidate < best:
                best = candidate
        # A distant flat patch may be a different functional area (e.g. a hob).
        if best is None or best[0] > max_shift**2:
            return None
        _, x, z, y = best
        self.height[z:z+d,x:x+w] = -1
        return (round(float(self.origin[0] + (x+rx)*STEP), 4),
                round(y, 3), round(float(self.origin[1] + (z+rz)*STEP), 4))


def world_position(parent, local):
    x, y, z = local
    angle = parent.get('rotY', 0)
    c, s = math.cos(angle), math.sin(angle)
    return dict(x=round(parent['x'] + c*x + s*z, 4),
                y=round(parent.get('y', 0) + y + .001, 4),
                z=round(parent['z'] - s*x + c*z, 4))
