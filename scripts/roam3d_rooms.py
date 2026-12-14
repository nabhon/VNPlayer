"""Art direction from the reference backgrounds. Coordinates are slab units."""
# floor theme, then (model, x, z, optional facing). X faces +X, Z faces +Z.
ROOMS = {
    'doctor_office': ('niansroom', []),
    'bar': ('beerhouse', [
        ('wine',-3,-4.9), ('wine',-2,-4.9), ('wine',-1,-4.9), ('wine',0,-4.9),
        ('bar',-1.5,-3), ('chair',-2.5,-1.8,'-Z'), ('chair',-.5,-1.8,'-Z'),
        ('sofa',-4.6,2), ('coffee',-2.8,2,'X'), ('plant',3,-4)]),
    'bridge': ('basicroom', [
        ('control',-3,-4), ('control',0,-4), ('control',3,-4),
        ('chair',0,-2.4,'-Z'), ('control',-3.8,.3,'X'), ('chair',-2.6,0,'-X'),
        ('console',-4,3,'X')]),
    'canteen': ('kitchen', [
        ('counter',-2,-4.8), ('water',2,-4.7), ('plant',4,-4.6),
        *((kind,x,z,face) for row in (-1,2.6) for x in (-2.6,2.6)
          for kind,z,face in [('desk',row,'Z'), ('chair',row-1,'Z'), ('chair',row+1,'-Z')])]),
    'command_corridor': ('icu', [
        ('display',-4.5,-3), ('console',-4.5,0), ('plant',-4.5,3.6), ('water',4,-3,'-X')]),
    'doctor_quarters': ('s2', [
        ('bed',-3.5,-4), ('night',-2.2,-4.8), ('desk',-4.6,1),
        ('chair',-3.4,1,'-X'), ('console',3,-4.5), ('books',0,-4.9)]),
    'dorm_corridor': ('basicroom', [
        ('sofa',-4.8,-2), ('water',-4.7,.2), ('sofa',-4.8,2.5), ('console',4,-3,'-X')]),
    'engineering': ('specimen', [
        ('reactor',-3.8,-3.8), ('workstation',0,-4), ('rack',3,-4.8),
        ('equipment',-4,1), ('chair',-2.7,1,'-X'), ('crate',-4,3), ('cart',4,-1)]),
    'greenhouse': ('kfc', [
        ('grow',-4.5,-3), ('grow',-4.5,0), ('grow',-1,-4.5), ('grow',2,-4.5),
        ('plant',4,-4), ('plant',-4,3), ('plant',2,-2), ('plant',-2,0),
        ('sofa',-1,3,'-Z'), ('coffee',-1,1.6)]),
    'living_room': ('niansroom', [
        ('display',-3.6,-4), ('display',3.6,-4), ('radio',4,-2),
        ('sofa',-4.5,1), ('coffee',-3,1,'X'), ('sofa',4,1,'-X'), ('coffee',2.5,1,'X')]),
    'lounge': ('s2', [
        ('plant',-4.7,-4.7), ('sofa',-4.6,-2), ('coffee',-3,-2,'X'),
        ('counter',1,-4.7), ('plant',4.5,-4.6), ('sofa',2,-.8), ('coffee',2,.8),
        ('plant',-4.5,2), ('chair',4,.8,'-X')]),
    'lower_corridor': ('shuttle', [
        ('rack',-4.8,-3), ('crate',-4,-1), ('crate',-4,0), ('crate',3,-3), ('radio',4,-3)]),
    'lower_deck': ('specimen', [
        ('server',-4.5,-4), ('rack',-4.8,-1), ('crate',-4,1), ('crate',-3,1),
        ('rack',2,-4.8), ('crate',3,-3.5)]),
    'main_corridor': ('closureroom', [
        ('console',-4,-3), ('radio',-4,-1), ('crate',-4,3),
        ('console',4,-2,'-X'), ('crate',4,2), ('crate',3,2)]),
    'medical_center': ('icu', [
        ('patient',-3,-4), ('monitor',-1,-4), ('patient',2,-4), ('monitor',4,-4),
        ('patient',-4.5,0), ('patient',-4.5,3), ('cart',2,-1), ('chair',4,-1,'-X')]),
    'meeting_lounge': ('restaurant', [
        ('books',-3,-4.9), ('plant',-4.8,-3), ('sofa',0,-3), ('coffee',0,-1.4),
        ('sofa',-3,0,'X'), ('sofa',3,0,'-X'), ('coffee',0,1), ('plant',4,-4)]),
    'prts_comms': ('basicroom', [
        ('server',-4.5,-3), ('server',-4.5,-1), ('server',-4.5,1),
        ('workstation',-1.1,-4), ('workstation',1.1,-4), ('radio',3,-4),
        ('control',0,-1.6), ('chair',0,.5,'-Z')]),
    'training_room': ('kitchen', [
        ('bag',-4,-3), ('bag',-4,0), ('bag',-4,3), ('rack',0,-4.7),
        ('crate',2,-4), ('crate',3,-4), ('sofa',4,1,'-X')]),
    'upper_deck': ('cultureroom', [
        ('scope',-4,-4.5), ('radio',0,-4), ('scope',4,-4.7), ('crate',-4,2), ('crate',-3,2)]),
    'warehouse': ('s2', [
        *(('rack',-4.8,z,'X') for z in (-4,-1.6,.8,3.2)),
        *(('rack',x,-4.8,'Z') for x in (-2,.4,2.8)),
        *(('crate',x,z) for x,z in [(-3,-3),(-3,-2),(3,-2),(3,-1),(4,-1),(3,3)])]),
}

# Secondary furniture groups around the primary reference landmarks.
DETAILS = {
    'doctor_office': [
        ('books',-5,2,'X'), ('plant',-4.8,-4), ('plant',.1,-4.5),
        ('plant',4.6,-4), ('sofa',2.4,-.5,'-Z'), ('night',4.4,-2),
        ('sofa',-2,3.5,'-Z'), ('coffee',-2,2.1), ('rug',-2,2.6),
        ('plant',-4,3.8)],
    'bar': [
        ('rug',-3.4,2,'X'), ('sofa',-1.1,2,'-X'),
        ('rug',2.8,1), ('sofa',2.8,-.4), ('coffee',2.8,1),
        ('sofa',2.8,2.5,'-Z'), ('plant',-4.6,-2), ('wine',1,-4.9)],
    'bridge': [
        ('workstation',-4.6,-1.9), ('chair',-2.5,-1.7,'-Z'), ('chair',3,-2.2,'-Z'),
        ('control',1,1), ('chair',1,2.2,'-Z'), ('console',4,1,'-X'),
        ('display',-1.6,-5.25), ('display',1.6,-5.25)],
    'canteen': [
        ('counter',-4.9,1,'X'), ('plant',-4.7,4.4), ('water',4.7,1,'-X'),
        ('plant',4.7,4.4), ('cart',.7,-4.5)],
    'command_corridor': [
        ('display',-4.5,1.7), ('plant',4,3,'-X'), ('sofa',4,0,'-X'),
        ('radio',4,1.9), ('radio',-4.5,-4.5)],
    'doctor_quarters': [
        ('rug',-2.5,-1), ('sofa',3.8,.3,'-X'), ('coffee',2.1,.3,'X'),
        ('rug',3,.3,'X'), ('plant',4,-2), ('night',-4.7,-4.8), ('water',-4.6,3)],
    'dorm_corridor': [
        ('rack',4,-.8,'-X'), ('rack',4,1.3,'-X'), ('crate',4,3),
        ('crate',3,3), ('plant',-4.6,-4.3)],
    'engineering': [
        ('workstation',2,-1.5), ('chair',2,.1,'-Z'), ('equipment',-1.8,2),
        ('chair',-1.8,3.2,'-Z'), ('rack',-4.8,-1), ('crate',-3.3,-1),
        ('crate',4,-3), ('crate',3,-3), ('cart',3,3)],
    'greenhouse': [
        ('plant',-3,-3), ('cactus',-2,-2.5), ('plant',-3,1.7),
        ('plant',-3,3), ('plant',0,-2.6), ('cactus',1,-2.6),
        ('plant',4,2), ('cactus',4,3), ('plant',4,4), ('cactus',3,4),
        ('cactus',1.4,3), ('sofa',4,-.5,'-X'), ('coffee',2.5,-.5,'X')],
    'living_room': [
        ('counter',0,-2), ('control',0,-4), ('rug',-3.5,1,'X'),
        ('rug',3.3,1,'X'), ('plant',-4.7,-2), ('plant',4.6,-2),
        ('chair',-1.5,-.8,'-Z'), ('chair',1.5,-.8,'-Z')],
    'lounge': [
        ('rug',-3.6,-2,'X'), ('rug',2,.4), ('sofa',2,2.3,'-Z'),
        ('sofa',-2,3.4,'-Z'), ('coffee',-2,2), ('rug',-2,2.5),
        ('cactus',4,3), ('chair',-1.5,-2,'-X')],
    'lower_corridor': [
        ('rack',4,-4.6), ('crate',4,-1.9), ('crate',3,-2),
        ('sofa',-4.6,2), ('console',4,2,'-X'), ('radio',4,.5)],
    'lower_deck': [
        ('rack',0,-4.8), ('rack',4,-4.8), ('crate',4,-3.5),
        ('crate',3,-2.5), ('crate',4,-2.5), ('cart',-3,-1.5),
        ('crate',-4,2), ('crate',-3,2), ('radio',3,3)],
    'main_corridor': [
        ('workstation',-1.5,-4.4), ('workstation',1.5,-4.4),
        ('console',-4,.6), ('crate',-3,3), ('crate',4,3), ('radio',4,0)],
    'medical_center': [
        ('patient',4.5,1,'-X'), ('patient',4.5,4,'-X'),
        ('monitor',-3.3,0), ('monitor',-3.3,3), ('cart',-1.6,-1),
        ('labdesk',0,2.5,'Z'), ('chair',0,3.7,'-Z')],
    'meeting_lounge': [
        ('rug',0,-2), ('rug',0,1), ('plant',-4,2), ('plant',4,2),
        ('sofa',0,2.5,'-Z'), ('books',1,-4.9), ('night',-3,-2), ('night',3,-2)],
    'prts_comms': [
        ('server',4,-3,'-X'), ('server',4,-1,'-X'), ('server',4,1,'-X'),
        ('control',-2.3,2), ('control',2.3,2), ('chair',-2.3,3.6,'-Z'),
        ('chair',2.3,3.6,'-Z'), ('radio',-3,-4)],
    'training_room': [
        ('rack',-2,-4.7), ('crate',2,-3), ('crate',3,-3),
        ('crate',-2.8,3.5), ('crate',-2.8,2.5), ('water',4,3), ('sofa',4,-2,'-X')],
    'upper_deck': [
        ('crate',-4,3), ('crate',-3,3), ('crate',-4,1), ('crate',3,-3),
        ('crate',4,-3), ('crate',4,-2), ('radio',-2,-4), ('radio',2,-4)],
    'warehouse': [
        *(('rack',1,z,'X') for z in (-2,.1,2.2)),
        *(('crate',x,z) for x in (-3,-1.85) for z in (.9,2,3.1)),
        ('crate',4.1,3.2), ('crate',4.1,2), ('crate',4.1,-2), ('crate',3,1.9)],
}
