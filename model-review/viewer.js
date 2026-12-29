// Loaded only while the review drawer is open. One WebGL context serves both views.
import * as T from "./three-bundle.js";

const decoder = new TextDecoder();
const clientError = code => Object.assign(new Error(code), {code});
const formats = ["glb","gltf","fbx","obj","stl"];
const MAX_TRIANGLES = 4_000_000;

// No external resources: models may be imported from an untrusted collection.
// Never resolve a path relative to the Console, a file URL or a network origin.
async function parse(bytes, format) {
  if (!formats.includes(format)) throw clientError("unsupported_format");
  const manager = new T.LoadingManager();
  const embedded = new Set();
  let incomplete = false;
  let loaded;
  const textures = new Promise(resolve => { loaded = resolve; });
  let loading = false;
  manager.onStart = () => { loading = true; };
  manager.onLoad = loaded;
  manager.onError = () => { incomplete = true; };
  manager.setURLModifier(url => {
    if (/^data:(?:image\/(?:png|jpe?g|webp|avif)|application\/(?:octet-stream|gltf-buffer));base64,/i.test(url)) return url;
    if (url.startsWith("blob:" + location.origin + "/")) {
      embedded.add(url);
      return url;
    }
    if (format === "fbx") {
      incomplete = true;
      return "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a5f8AAAAASUVORK5CYII=";
    }
    throw clientError("external_resource");
  });
  try {
    let node, clips;
    if (format === "glb" || format === "gltf") {
      let json = bytes;
      if (format === "glb") {
        const header = new DataView(bytes);
        if (bytes.byteLength < 20 || header.getUint32(0, true) !== 0x46546c67) throw clientError("invalid_model");
        const length = header.getUint32(12, true);
        if (length > 12 * 1024 * 1024) throw clientError("too_complex");
        json = new Uint8Array(bytes,20,length);
      }
      const doc = JSON.parse(decoder.decode(json));
      for (const block of [...doc.images || [], ...doc.buffers || []]) {
        if (block.uri !== undefined && !/^data:/i.test(block.uri)) throw clientError("external_resource");
        if (block.byteLength > 64 * 1024 * 1024) throw clientError("too_large");
      }
      if (doc.extensionsRequired?.some(s => ["KHR_draco_mesh_compression","KHR_texture_basisu"].includes(s)))
        throw clientError("unsupported_compression");
      if (doc.nodes?.length > 50000 || doc.accessors?.some(a => a.count > 12000000)) throw clientError("too_complex");
      const model = await new T.GLTFLoader(manager).setMeshoptDecoder(T.MeshoptDecoder).parseAsync(bytes, "");
      node = model.scene || model.scenes[0];
      clips = model.animations;
    } else if (format === "obj") {
      node = new T.OBJLoader(manager).parse(decoder.decode(bytes));
      incomplete = !!node.materialLibraries?.length;
    } else if (format === "fbx") {
      node = new T.FBXLoader(manager).parse(bytes, "");
      if (loading) await textures;
    } else {
      const geometry = new T.STLLoader(manager).parse(bytes);
      node = new T.Mesh(geometry, new T.MeshStandardMaterial({
        color: geometry.hasColors ? 0xffffff : 0xb6cbe0, vertexColors: !!geometry.hasColors, side: T.DoubleSide
      }));
    }
    if (!node) throw clientError("invalid_model");
    return {node, clips: (clips || node.animations || []).filter(c => c.duration > 0), incomplete};
  } finally {
    for (const url of embedded) URL.revokeObjectURL(url);
  }
}

function disposeModel(node) {
  const resources = new Set();
  node.traverse(mesh => {
    if (mesh.skeleton) resources.add(mesh.skeleton);
    if (mesh.geometry) resources.add(mesh.geometry);
    for (const material of [mesh.material].flat()) {
      if (!material) continue;
      resources.add(material);
      for (const prop of Object.values(material)) if (prop?.isTexture) resources.add(prop);
    }
  });
  for (const value of resources) {
    if (value.isTexture) value.source?.data?.close?.();
    value.dispose?.();
  }
}

function contactTexture() {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 128;
  const ctx = canvas.getContext("2d");
  const shade = ctx.createRadialGradient(64,64,0,64,64,64);
  for (const [t, alpha] of [[0,.52],[.54,.36],[.82,.09],[1,0]])
    shade.addColorStop(t, "rgba(6,12,24," + alpha + ")");
  ctx.fillStyle = shade;
  ctx.fillRect(0,0,128,128);
  return new T.CanvasTexture(canvas);
}

export function createStudio(canvas, onFrame, onFailure) {
  if (!canvas.getContext("webgl2", {antialias:true,alpha:true,powerPreference:"low-power"}))
    throw clientError("no_webgl");
  const gl = new T.WebGLRenderer({canvas, alpha:true, antialias:true, powerPreference:"low-power"});
  gl.toneMapping = T.NeutralToneMapping;
  gl.setClearColor(0x000000, 0);
  gl.autoClear = false;
  const studio = new T.RoomEnvironment();
  const pmrem = new T.PMREMGenerator(gl);
  const env = pmrem.fromScene(studio, .045, .1, 100, {size:128});
  studio.dispose();
  pmrem.dispose();
  const shadow = new T.Mesh(new T.PlaneGeometry(1,1),
    new T.MeshBasicMaterial({map:contactTexture(), transparent:true, depthWrite:false}));
  shadow.rotation.x = -Math.PI/2;
  const clay = new T.MeshStandardMaterial({color:0xdddcd9, roughness:.7, side:T.DoubleSide});
  const wire = new T.MeshBasicMaterial({color:0x439ad6, wireframe:true});
  const scene = new T.Scene(), camera = new T.PerspectiveCamera(32, 1, .015, 100);
  scene.environment = env.texture;
  scene.environmentIntensity = .56;
  const hemi = new T.HemisphereLight(0xf2faff, 0xad9f95, 1.32);
  const key = new T.DirectionalLight(0xfff6e3, 2.2);
  const rim = new T.DirectionalLight(0xbadfff, 2.65);
  key.position.set(-2.8,4.5,3.3); rim.position.set(2,2,-3);
  scene.add(hemi,key,rim,shadow);
  const controls = new T.OrbitControls(camera,canvas);
  controls.autoRotateSpeed = 1.65;
  controls.minDistance = .8;
  controls.maxDistance = 16;
  controls.enableDamping = false;
  const direction = new T.Vector3(2.7,1.9,5.4).normalize();
  const entries = new Set();
  let a = null, b = null, mode = "original", playing = false, spinning = false;
  let stamp = 0, raf = 0, running = false, disposed = false, visible = true, lastAspect = 0;
  // Reserve headroom for moving parts, the comparison labels and the scrubber.
  const animated = () => a?.action || b?.action;
  const distance = ratio => (animated() ? (b ? 4.24 : 3.9) : 3.55) / Math.min(1,ratio);
  function reset() {
    const ratio = Math.max(.4,canvas.clientWidth / Math.max(1,canvas.clientHeight) / (b ? 2 : 1));
    controls.target.set(0,animated() ? .09 : 0,0);
    camera.position.copy(direction).multiplyScalar(distance(ratio)).add(controls.target);
    controls.update();
    lastAspect = ratio;
    request();
  }
  function draw(entry, view, x, w, h, preview=false) {
    if (!entry) return;
    view.aspect = w/h;
    view.updateProjectionMatrix();
    const style = preview ? "original" : mode;
    shadow.visible = style !== "wire";
    shadow.position.y = -entry.half.y - .009;
    shadow.scale.set(Math.max(.6,entry.half.x)*2.85,Math.max(.48,entry.half.z)*3.2,1);
    scene.add(entry.group);
    scene.overrideMaterial = style === "clay" ? clay : style === "wire" ? wire : null;
    gl.setViewport(x,0,w,h);
    gl.setScissor(x,0,w,h);
    gl.render(scene,view);
    scene.remove(entry.group);
    scene.overrideMaterial = null;
  }
  function size(w,h) {
    if (canvas.width !== w || canvas.height !== h) gl.setSize(w,h,false);
    gl.setScissorTest(false);
    gl.clear();
    gl.setScissorTest(true);
  }
  function render() {
    if (disposed || !canvas.clientWidth || !canvas.clientHeight) return;
    const ratio=Math.min(1.75,window.devicePixelRatio||1);
    const w=Math.max(2,Math.floor(canvas.clientWidth*ratio)),h=Math.max(1,Math.floor(canvas.clientHeight*ratio));
    const split=b?Math.floor(w/2):w;
    size(w,h);
    draw(a,camera,0,split,h);
    if(b)draw(b,camera,split,w-split,h);
  }
  function request() {
    if(!disposed && !raf && !running && visible && !document.hidden) raf=requestAnimationFrame(tick);
  }
  function tick(now) {
    raf=0;
    if (disposed || !visible || document.hidden) return;
    running=true;
    const dt=stamp ? Math.min(.055,(now-stamp)/1000) : 0;
    stamp=now;
    if (spinning) {
      controls.autoRotate=true; controls.update(dt); controls.autoRotate=false;
    }
    if (playing) {
      const entry = a?.action ? a : b;
      if(entry?.action) {
        entry.mixer.update(dt);
        const fraction=entry.action.time / entry.clips[entry.clip].duration;
        if(a?.action && b?.action) {
          b.action.time=fraction*b.clips[b.clip].duration;
          b.mixer.update(0);
        }
        onFrame(fraction);
      }
    }
    try { render(); }
    catch { playing=spinning=false;onFailure("invalid_model"); }
    running=false;
    if ((playing || spinning) && a) request();
    else stamp=0;
  }
  function resized() {
    const aspect = canvas.clientWidth / Math.max(1,canvas.clientHeight) / (b ? 2 : 1);
    if (aspect > 0 && lastAspect) {
      const scale = distance(Math.max(.4,aspect))/distance(lastAspect);
      camera.position.sub(controls.target).multiplyScalar(scale).add(controls.target);
      lastAspect=Math.max(.4,aspect);
    }
    request();
  }
  const watch = new ResizeObserver(resized);
  watch.observe(canvas);
  const intersection = new IntersectionObserver(([state]) => {visible=state.isIntersecting;if(visible)request();});
  intersection.observe(canvas);
  const onLost = event => {if(!disposed){event.preventDefault();onFailure("no_webgl");}};
  canvas.addEventListener("webglcontextlost",onLost);
  controls.addEventListener("change",request);
  document.addEventListener("visibilitychange",request);
  reset();

  function clip(entry,index) {
    if(!entry?.mixer || !entry.clips[index]) return;
    entry.mixer.stopAllAction();
    entry.clip=index;
    entry.action=entry.mixer.clipAction(entry.clips[index]).reset().play();
    entry.mixer.update(0);
  }
  async function load(bytes,format) {
    const {node,clips,incomplete}=await parse(bytes,format);
    try {
      if(disposed)throw clientError("cancelled");
      let triangles=0,meshes=0;
      const materials=new Set();
      const lights=[];
      node.traverse(child=>{
        if(child.isLight) lights.push(child);
        if(!child.isMesh)return;
        const geom=child.geometry;
        if (!geom?.attributes?.position) return;
        triangles+=Math.floor((geom.index || geom.attributes.position).count/3)*(child.isInstancedMesh?child.count:1);
        if(!geom.attributes.normal)geom.computeVertexNormals();
        for(const material of [child.material].flat())materials.add(material);
        meshes++;
      });
      for(const light of lights)light.removeFromParent();
      if(!triangles)throw clientError("invalid_model");
      if(triangles>MAX_TRIANGLES)throw clientError("too_complex");
      node.updateMatrixWorld(true);
      const bounds=new T.Box3().setFromObject(node,true);
      const half=bounds.getSize(new T.Vector3()).multiplyScalar(.5);
      const radius=half.length();
      if(!Number.isFinite(radius)||radius<=0)throw clientError("invalid_model");
      const group=new T.Group(), center=new T.Group();
      group.scale.setScalar(1/radius);
      center.position.copy(bounds.getCenter(new T.Vector3())).negate();
      center.add(node); group.add(center);
      const entry={node,group,clips,half:half.divideScalar(radius),incomplete,
        triangles,meshes,materials:materials.size,mixer:clips.length?new T.AnimationMixer(node):null};
      clip(entry,0);
      entries.add(entry);
      return entry;
    } catch(error) { disposeModel(node); throw error; }
  }
  function release(entry) {
    if(!entries.delete(entry))return;
    if(a===entry)a=null;
    if(b===entry)b=null;
    entry.mixer?.stopAllAction();
    entry.mixer?.uncacheRoot(entry.node);
    disposeModel(entry.node);
  }
  function thumbnail(entry) {
    const small=new T.PerspectiveCamera(32,1,.015,100);
    small.position.copy(direction).multiplyScalar(3.27);
    small.lookAt(0,0,0);
    size(200,174); draw(entry,small,0,200,174,true);
    const value=canvas.toDataURL("image/webp",.88);
    render();
    return value;
  }
  function seek(fraction) {
    for(const e of [a,b]) {
      if(!e?.action)continue;
      e.action.time=Math.min(.99999,fraction)*e.clips[e.clip].duration;
      e.mixer.update(0);
    }
    request();
  }
  return {
    load, release, thumbnail, reset,
    show(primary,secondary=null) {
      a=primary;b=secondary;playing=false;
      seek(0); reset();
    },
    setMode(value) { mode=value; request(); },
    setLight(warm) {
      key.color.set(warm?0xffbd7b:0xfff6e3);
      key.position.set(warm?3.5:-2.8,4.5,3.3);
      rim.position.set(warm?-2:2,2,-3);
      scene.environmentIntensity=warm?.32:.56;
      request();
    },
    spin(value) {spinning=value;request();},
    play(value) {playing=value;request();},
    seek,
    clip(index) {
      clip(a?.action?a:b,index);
      seek(0);
    },
    dispose() {
      disposed=true;
      cancelAnimationFrame(raf);
      watch.disconnect(); intersection.disconnect();
      document.removeEventListener("visibilitychange",request);
      canvas.removeEventListener("webglcontextlost",onLost);
      controls.dispose();
      for(const entry of entries)release(entry);
      disposeModel(shadow); clay.dispose(); wire.dispose(); env.dispose();
      gl.dispose(); gl.forceContextLoss();
    }
  };
}
