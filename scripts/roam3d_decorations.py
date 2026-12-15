"""Reviewed tabletop prefabs and room-specific placement hints for Roam."""
from functools import lru_cache
from io import BytesIO

from PIL import Image

from roam3d_selection import measure
from roam3d_surfaces import Surfaces, parent_geometry, world_position


# Prefabs often represent floor-sized arrangements. Specify the longest side
# in stage units so they read as personal items next to a seated operator.
CATALOG = {
    'lantern': ('abyssal_handlamp', .39),
    'parts': ('act36d0_materialbox', .42),
    'pencils': ('classroom_stationeryholder', .37),
    'plant': ('college_pottedplant', .36),
    'produce': ('countryside_basket', .29),
    'tools': ('dormw_toolbox', .44),
    'sunflowers': ('fnearl_potted', .38),
    'watering': ('fnearl_wateringcan', .4),
    'chess': ('memorycloister_chess', .26),
    'lamp': ('midautumn_handlamp', .36),
    'planter': ('mis_pottedplant', .29),
    'magazines': ('musicalstore_basket', .38),
    'water': ('nightview_bottles', .225),
    'globe': ('nightview_globe', .36),
    'tissues': ('observation_incubator', .225),
    'files': ('office_storagebox', .34),
    'vase': ('perfumer_vase', .36),
    'ice': ('pizzeria_icebucket', .39),
    'satchel': ('postoffice_bag', .44),
    'flask': ('prison_thermos', .32),
    'folder': ('rhinelab_folder_o', .38),
    'herbs': ('rhodeskitchen_spicesplant', .31),
    'fruit': ('samiroom_basket', .21),
    'books': ('spirit_book', .325),
    'snacks': ('teacanteen_snackbox', .32),
    'basket': ('templefair_basket', .31),
    'hatbox': ('trainstation_hatbox', .4),
    'notes': ('yanprivateschool_books', .37),
}

# Parent id, item, preferred local X/Z. Fit runs AFTER the room is finalized.
# These are intentional groupings; never substitute unrelated generic clutter.
ROOM_DETAILS = {
    'doctor_office': [
        ('desk_main', 'folder', -.28, -.12), ('desk_main', 'pencils', .61, -.18),
        ('desk_main', 'flask', -.65, -.26), ('table_lounge', 'books', -.35, .05),
        ('table_lounge', 'tissues', .4, 0), ('extra_coffee_8', 'plant', .2, 0)],
    'doctor_quarters': [
        ('desk_3', 'notes', .38, -.1), ('desk_3', 'water', -.5, -.14),
        ('books_6', 'satchel', -.4, 0), ('coffee_9', 'snacks', -.32, 0),
        ('coffee_9', 'lamp', .4, 0)],
    'greenhouse': [
        ('coffee_10', 'watering', .42, 0), ('grow_4', 'planter', -.54, .14),
        ('coffee_23', 'sunflowers', .4, 0)],
    'bar': [
        ('bar_5', 'ice', -.7, 0), ('bar_5', 'lamp', .8, 0),
        ('coffee_9', 'snacks', .3, .1), ('coffee_9', 'ice', -.4, 0),
        ('coffee_15', 'water', 0, 0)],
    'canteen': [
        ('counter_1', 'produce', 1.78, 0), ('counter_16', 'herbs', 1.78, 0),
        ('desk_4', 'water', -.4, 0), ('desk_10', 'water', .4, 0),
        ('desk_7', 'fruit', -.4, .27)],
    'living_room': [
        ('coffee_5', 'chess', -.32, 0), ('coffee_7', 'magazines', .4, 0),
        ('counter_8', 'globe', .4, 0), ('counter_8', 'books', -.1, -.14),
        ('control_9', 'water', .5, 0)],
    'lounge': [
        ('coffee_3', 'lamp', 0, 0), ('counter_4', 'basket', .45, 0),
        ('counter_4', 'magazines', -.4, 0), ('coffee_7', 'vase', 0, 0),
        ('coffee_14', 'water', 0, 0)],
    'meeting_lounge': [
        ('coffee_4', 'folder', .4, 0), ('night_16', 'flask', 0, 0),
        ('coffee_7', 'notes', .42, -.10), ('coffee_7', 'water', .52, .2),
        ('night_15', 'vase', 0, 0)],
    'bridge': [
        ('control_1', 'water', .75, .15), ('control_3', 'flask', .75, .15),
        ('control_5', 'pencils', .75, .15), ('control_11', 'water', .75, .15)],
    'prts_comms': [
        ('workstation_4', 'flask', -.6, .6), ('workstation_5', 'tissues', .3, -.48),
        ('control_7', 'files', .3, 0), ('control_12', 'pencils', -.4, 0),
        ('control_13', 'books', .34, 0)],
    'engineering': [
        ('crate_6', 'tools', 0, 0), ('cart_16', 'files', 0, 0),
        ('workstation_2', 'flask', -.6, .6), ('crate_13', 'lantern', -.24, -.4),
        ('workstation_8', 'pencils', .3, -.48)],
    'medical_center': [
        ('labdesk_14', 'files', -.75, .28), ('labdesk_14', 'pencils', 1.22, .38),
        ('labdesk_14', 'tissues', 1.28, .04)],
    'training_room': [
        ('crate_5', 'water', .05, 0), ('crate_6', 'flask', .1, 0),
        ('crate_9', 'tissues', 0, 0), ('crate_12', 'water', 0, 0)],
    'warehouse': [
        ('crate_8', 'parts', 0, 0), ('crate_17', 'satchel', 0, 0),
        ('crate_22', 'hatbox', 0, 0), ('crate_26', 'tools', 0, 0)],
    'upper_deck': [
        ('crate_9', 'lantern', -.22, 0), ('crate_9', 'tools', .25, 0),
        ('crate_11', 'hatbox', -.26, 0), ('crate_11', 'satchel', .2, 0)],
    'lower_deck': [
        ('crate_3', 'tools', 0, 0), ('crate_4', 'parts', .08, .07),
        ('crate_6', 'lantern', -.2, -.4), ('crate_14', 'hatbox', 0, 0)],
    'command_corridor': [
        ('radio_8', 'files', -.24, .19), ('radio_9', 'pencils', 0, 0),
        ('radio_8', 'water', -.2, -.07)],
    'dorm_corridor': [('rack_5', 'lamp', -.5, 0), ('rack_6', 'vase', -.5, 0)],
    'lower_corridor': [('radio_11', 'flask', .22, .14), ('console_10', 'lantern', 0, 0)],
    'main_corridor': [
        ('console_1', 'files', .26, -.48), ('console_4', 'pencils', .26, -.48),
        ('workstation_7', 'lamp', -.6, .6), ('console_9', 'tissues', .26, -.48)],
}


@lru_cache(None)
def mini_texture(path):
    """Bound texture memory for details that occupy only a few screen pixels."""
    with Image.open(path) as image:
        rgba = image.convert('RGBA')
        rgba.thumbnail((256, 256), Image.Resampling.LANCZOS)
        out = BytesIO()
        rgba.save(out, 'PNG')
        return out.getvalue()


def decorate(room, props, models, source, resolve):
    parents = {p['id']: p for p in props}
    surfaces = {}
    remaining = 10  # Extra mesh parts per room, including transparent layers.
    for parent_id, item, x, z in ROOM_DETAILS.get(room, []):
        parent = parents[parent_id]
        key, length = CATALOG[item]
        model = models[f'furni_{key}_01']
        if len(model['parts']) > remaining:
            continue
        if parent_id not in surfaces:
            surfaces[parent_id] = Surfaces(parent_geometry(parent, resolve))
        width, height, depth = measure(source, model)
        factor = length / max(width, height, depth)
        position = surfaces[parent_id].place(width*factor, depth*factor, (x,z), max_shift=.35)
        if position is None:
            continue
        remaining -= len(model['parts'])
        prop = dict(id=f'decor_{parent_id}_{item}', scale=round(model['scale']*factor, 7),
                    rotY=parent.get('rotY', 0), **world_position(parent, position),
                    surface=dict(parentId=parent_id, offsetX=position[0], offsetZ=position[2]))
        yield prop, model
