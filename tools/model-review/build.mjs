// Regenerate the strictly local ES module and matching third-party notices.
import { build } from "esbuild";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import path from "node:path";

const here = fileURLToPath(new URL(".", import.meta.url));
const out = process.argv[2] || path.resolve(here, "../../model-review");
await mkdir(out, {recursive: true});
await build({
  stdin: {
    resolveDir: here,
    contents: [
      "export { WebGLRenderer, PerspectiveCamera, Scene, Group, Box3, Vector3, Color, " +
        "DirectionalLight, HemisphereLight, Mesh, PlaneGeometry, CanvasTexture, MeshBasicMaterial, " +
        "MeshStandardMaterial, MeshNormalMaterial, LineSegments, WireframeGeometry, LineBasicMaterial, " +
        "LoadingManager, AnimationMixer, PMREMGenerator, SRGBColorSpace, DoubleSide, NeutralToneMapping } from 'three';",
      ...["GLTFLoader", "FBXLoader", "OBJLoader", "STLLoader"].map(loader =>
        "export { "+loader+" } from 'three/addons/loaders/"+loader+".js';"),
      "export {OrbitControls} from 'three/addons/controls/OrbitControls.js';",
      "export {RoomEnvironment} from 'three/addons/environments/RoomEnvironment.js';",
      "export {MeshoptDecoder} from 'three/addons/libs/meshopt_decoder.module.js';"
    ].join("\n")
  },
  bundle: true, format: "esm", target: "es2022", minify: true, legalComments: "none",
  banner: {js: "/*! three.js, fflate and meshoptimizer. See THIRD-PARTY.txt. Built by tools/model-review/build.mjs. */"},
  outfile: path.join(out, "three-bundle.js")
});
const license = lib => readFile(path.join(here,"node_modules",lib,"LICENSE"),"utf8");
const three = await license("three");
const mesh = three.replace(/^Copyright.*$/m, "Copyright (C) 2016-2024, by Arseny Kapoulkine (arseny.kapoulkine@gmail.com)");
await writeFile(path.join(out,"THIRD-PARTY.txt"), [
  "three.js r180 · https://github.com/mrdoob/three.js\n" + three,
  "fflate 0.8.2 · https://github.com/101arrowz/fflate\n" + await license("fflate"),
  "meshoptimizer 0.22 · https://github.com/zeux/meshoptimizer\n" + mesh
].join("\n\n"));
