// Written by design/hero/generate.py. x and y are in dots, from the middle and the top of the scene.
import sky from "./sky.png";
import athena from "./athena.png";
import goddess from "./goddess.png";
import zeus from "./zeus.png";
import hermes from "./hermes.png";
import lyre from "./lyre.png";
import mist from "./mist.png";

export const layers = {
  sky: { src: sky, x: -720, y: 0, w: 1440, h: 300 },
  athena: { src: athena, x: -388, y: 68, w: 172, h: 232 },
  goddess: { src: goddess, x: 212, y: 92, w: 190, h: 196 },
  zeus: { src: zeus, x: -260, y: 64, w: 184, h: 236 },
  hermes: { src: hermes, x: 80, y: 72, w: 186, h: 228 },
  lyre: { src: lyre, x: -100, y: 0, w: 200, h: 300 },
  mist: { src: mist, x: -720, y: 0, w: 1440, h: 300 },
};
