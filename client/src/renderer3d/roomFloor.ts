import * as THREE from "three";

export function roomFloor(tex: THREE.Texture, url: string): THREE.Texture {
  // Building exports pack a wide floor strip below unused atlas space.
  // Mirror three strips to preserve tile proportions and avoid seams.
  if (/\/TX_.+_floor_\d+\.png$/i.test(url)) {
    const image = tex.image as HTMLImageElement;
    const canvas = document.createElement("canvas");
    canvas.width = canvas.height = 1023;
    const ctx = canvas.getContext("2d")!;
    for (let row = 0; row < 3; row++) {
      ctx.save();
      ctx.translate(0, (row + row % 2) * 341);
      ctx.scale(1, row % 2 ? -1 : 1);
      ctx.drawImage(image, image.width * .04, image.height * .715,
        image.width * .92, image.height * .275, 0, 0, 1023, 341);
      ctx.restore();
    }
    tex.dispose();
    tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
  }
  tex.anisotropy = 4;
  return tex;
}
