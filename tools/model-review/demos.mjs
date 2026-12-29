// Three original tabletop props. No Blender, Unity, textures or external assets required.
import * as T from "three";
import {RoundedBoxGeometry} from "three/addons/geometries/RoundedBoxGeometry.js";
import {mergeGeometries, mergeVertices} from "three/addons/utils/BufferGeometryUtils.js";
import {GLTFExporter} from "three/addons/exporters/GLTFExporter.js";
import validator from "gltf-validator";
import {mkdir, writeFile} from "node:fs/promises";
import path from "node:path";
import {fileURLToPath} from "node:url";

const dir = path.join(process.argv[2] || fileURLToPath(new URL("../../model-review", import.meta.url)), "demos");
await mkdir(dir, {recursive:true});
globalThis.FileReader = class {
  async readAsArrayBuffer(blob) {
    this.result = await blob.arrayBuffer();
    this.onloadend?.();
  }
};

const pi = Math.PI, sides = [-1,1];
function chest(kind) {
  const magic = kind === "astral", forge = kind === "foundry";
  const root = new T.Group(), box = new T.Group(), lid = new T.Group();
  root.name = kind; box.name = "Body"; lid.name = "Lid";
  root.add(box,lid);
  let part = box;
  function mat(name,color,metalness=.14,roughness=.54,emissive=0) {
    const m=new T.MeshStandardMaterial({color,metalness,roughness,emissive,side:T.DoubleSide});
    m.name=name; return m;
  }
  const deep=mat("Inlay",magic?0x251e50:forge?0x212434:0x113c49);
  const wood=mat("Enamel",magic?0x4c3894:forge?0xb43e21:0x117e83);
  const alt=mat("Enamel 2",magic?0x6751b4:forge?0xe0622a:0x21a096);
  const edge=mat("Pale metal",magic?0xffdf98:forge?0xabbdca:0xffcc65,.55,.33);
  const gold=mat("Metal",magic?0xcd8433:forge?0x505769:0xd48128,.52,.4);
  const dark=mat("Oxidized",magic?0x40346d:forge?0x2e3546:0x673623,.32);
  const leather=mat("Binding",magic?0x978ad9:forge?0x853720:0x9e4626);
  const gem=mat("Facets",magic?0x76f5ff:forge?0xff8b31:0x57fbde,.22,.18,magic?0x145379:forge?0xa42600:0x0a604b);
  const shine=mat("Bright",0xffedb3,.24,.28,0x5c3610);
  const r=.83, seam=1.26, anchor=new T.Vector3(0,seam,-r);
  function put(geometry,material,x,y,z,rx=0,ry=0,rz=0) {
    const obj=new T.Mesh(geometry,material);
    obj.position.set(x,y,z); obj.rotation.set(rx,ry,rz); part.add(obj);
    return obj;
  }
  function block(m,x,y,z,w,h,d,b=.025,rz=0,ry=0) {
    const g=b?new RoundedBoxGeometry(w,h,d,1,b):new T.BoxGeometry(w,h,d);
    return put(g,m,x,y,z,0,ry,rz);
  }
  function disc(m,x,y,z,rad,len,n=10,axis="z") {
    return put(new T.CylinderGeometry(rad,rad,len,n),m,x,y,z,axis==="z"?pi/2:0,0,axis==="x"?pi/2:0);
  }
  function ring(m,x,y,z,rad,tube,axis="z",n=24) {
    return put(new T.TorusGeometry(rad,tube,6,n),m,x,y,z,axis==="y"?pi/2:0,axis==="x"?pi/2:0);
  }
  function jewel(m,x,y,z,w,h,d) {
    const obj=put(new T.OctahedronGeometry(1),m,x,y,z);
    obj.scale.set(w,h,d);
    return obj;
  }
  function strip(m,x,w,rad,a,b,steps) {
    const shape=new T.Shape();
    for(let k=0;k<=steps;k++) {
      const theta=a+(b-a)*k/steps;
      const p=[-Math.cos(theta)*rad,Math.sin(theta)*rad];
      if(!k) shape.moveTo(...p); else shape.lineTo(...p);
    }
    for(let k=steps;k>=0;k--) {
      const theta=a+(b-a)*k/steps;
      shape.lineTo(-Math.cos(theta)*(rad-.083),Math.sin(theta)*(rad-.083));
    }
    shape.closePath();
    put(new T.ExtrudeGeometry(shape,{depth:w,bevelEnabled:false}),m,x-w/2,seam,0,0,pi/2);
  }
  const wide=forge?1.5:magic?1.18:1.35;
  // Four feet, an inset floor and a hollow interior visible when opened.
  block(deep,0,.21,0,wide*2,.21,1.63,.065);
  for(const s of sides) {
    for(const t of sides) {
      block(gold,s*(wide-.19),.15,t*.655,.415,.25,.39,.055);
      block(edge,s*(wide-.19),.092,t*.655,.365,.081,.36,.03);
    }
    block(deep,s*(wide-.065),.72,0,.14,1.04,1.59);
    block(deep,0,.72,s*.76,2*wide,1.04,.135);
    for(let j=0;j<3;j++) {
      block(j===1?alt:wood,0,.45+j*.265,s*.82,2*wide,.258,.085,.02);
      block(j===1?alt:wood,s*wide,.45+j*.265,0,.085,.258,1.64,.02);
    }
    for(const y of [.285,1.185]){
      block(y<1?gold:edge,0,y,s*.84,2*wide+.055,.122,.115);
      block(y<1?gold:edge,s*wide,y,0,.12,.122,1.7);
    }
    const x=s*(wide-.19);
    for(const t of sides){
      const z=t*.899;
      block(dark,x,.737,z,.256,.978,.08);
      block(gold,x,.75,z+t*.03,.207,.99,.087);
      for(const y of [.418,.994]) disc(edge,x,y,z+t*.085,.057,.054,8);
      block(edge,x,1.167,z+t*.045,.27,.143,.123);
      block(gold,s*(wide+.027),.72,t*.715,.098,.95,.215);
    }
    for(const j of sides) disc(edge,s*(wide+.083),.845,j*.285,.104,.089,10,"x");
    ring(dark,s*(wide+.15),.746,0,.3,.05,"x",16);
    block(leather,s*(wide+.16),.472,0,.145,.148,.385,.07);
    disc(gold,s*wide*.54,seam,-.835,.08,.47,12,"x");
  }
  block(dark,0,.334,0,2*wide-.28,.05,1.365);
  // A shallow tray with stacks, so its contents are visible from the default camera.
  block(dark,0,.674,0,2*wide-.28,.615,1.365,.035);
  for(let j=-1;j<=1;j++)for(let i=-3;i<=3;i++) {
    const x=i*.284+j*.045,z=j*.38+(i%2)*.038;
    const layers=1+(7*i+4*j+30)%3;
    for(let k=0;k<layers;k++)disc(k%2?gold:edge,x,.998+.048*k,z,.137,.047,10,"y");
    if(magic&&layers===3)jewel(gem,x,1.165,z,.108,.125,.118);
    else disc(shine,x,1.023+.048*(layers-1),z,.082,.007,10,"y");
  }
  part=lid;
  if(forge) {
    block(deep,0,1.445,0,wide*2+.08,.38,1.7,.085);
    block(alt,0,1.56,0,wide*2-.065,.339,1.626,.098);
    for(const s of sides) {
      block(wood,0,1.465,s*.83,wide*2-.102,.21,.08);
      for(const dx of [.12,.42])block(gold,s*(wide-dx),1.579,0,.19,.39,1.81,.048);
      block(edge,s*(wide-.275),1.732,0,.52,.12,1.726,.058);
      for(let i=0;i<4;i++)block(dark,s*.56,1.735,i*.236-.35,.475,.034,.085,.014);
      block(dark,s*.45,1.811,0,.31,.17,.27);
    }
    block(gold,0,1.914,0,1.23,.161,.25,.051);
    block(leather,0,1.921,0,.716,.188,.269,.045);
  } else {
    strip(deep,0,wide*2-.064,r-.057,0,pi,24);
    for(let i=0;i<10;i++)strip(i%2?wood:alt,0,wide*2,r,i*pi/10+.006,(i+1)*pi/10-.006,3);
    for(const s of sides){
      const x=s*(wide-.19);
      for(let j=0;j<5;j++) {
        const h=(j+.5)*.159;
        block(j%2?wood:alt,s*(wide-.035),seam+h,0,.147,.156,Math.sqrt(r*r-h*h)*2,.022);
      }
      strip(edge,s*(wide+.004),.106,r+.039,0,pi,24);
      strip(dark,x,.25,r+.034,0,pi,24);
      strip(magic?gold:leather,x,.198,r+.066,0,pi,24);
      for(const n of sides)strip(edge,x+n*.093,.037,r+.078,0,pi,24);
      for(let j=0;j<7;j++) {
        const a=.175+j*.462;
        put(new T.CylinderGeometry(.043,.053,.046,8),edge,x,seam+Math.sin(a)*(r+.069),Math.cos(a)*(r+.069),pi/2-a);
      }
    }
    for(const s of sides)block(edge,0,seam+.046,s*r,wide*2+.09,.084,.109);
  }
  // Distinct clasps and silhouettes. The front hardware is attached to the moving lid.
  if(magic) {
    for(const s of sides){
      for(let i=0;i<3;i++) {
        const x=s*(.41+.114*i);
        block(gold,x,1.16+i*.176,1.006,.68,.135,.073,.026,s*(.29+i*.072));
        block(edge,x,1.19+i*.176,1.043,.645,.068,.062,.019,s*(.29+i*.072));
      }
      for(let i=0;i<2;i++) {
        const x=s*(.43+.395*i);
        put(new T.CylinderGeometry(.046,.119,.372+i*.16,5),gold,x,2.194+i*.072,0,0,0,-s*.431);
        jewel(gem,x+s*.105,2.375+i*.154,0,.078,.151,.078);
      }
      part=box;
      for(const q of [0,1]) {
        const x=s*(.51+.215*q);
        jewel(edge,x,.658+q*.126,.895,.057,.109,.039);
      }
      part=lid;
    }
    disc(gold,0,2.084,0,.343,.144,10,"y");
    ring(edge,0,2.171,0,.255,.038,"y");
    jewel(gem,0,2.41,0,.235,.405,.235);
    block(dark,0,1.169,1.011,.655,.655,.124,.074,pi/4);
    block(edge,0,1.169,1.083,.593,.593,.088,.062,pi/4);
    block(deep,0,1.169,1.126,.45,.45,.08,.042,pi/4);
    jewel(gem,0,1.169,1.178,.255,.319,.123);
    jewel(shine,0,1.204,1.30,.055,.11,.021);
  } else if (forge) {
    for(const s of sides) {
      block(dark,s*.839,1.2,.963,.341,.612,.151,.05);
      block(edge,s*.839,1.239,1.01,.219,.433,.128,.02);
      disc(gold,s*.839,1.144,1.089,.092,.091,8);
      part=box;
      for(let j=0;j<3;j++)block(gem,s*.903,.478+j*.102,.899,.421,.047,.06,.012);
      block(gold,s*wide,.699,0,.18,.78,.25,.045);
      part=lid;
    }
    disc(dark,0,1.093,.931,.466,.15,8);
    disc(edge,0,1.093,1.013,.391,.079,8);
    disc(deep,0,1.093,1.067,.314,.092,8);
    ring(gem,0,1.093,1.122,.247,.032,"z",12);
    for(let i=0;i<8;i++)disc(gold,.383*Math.cos(i*pi/4),1.093+.383*Math.sin(i*pi/4),1.071,.04,.053,8);
    block(gem,0,1.088,1.152,.222,.222,.094,.036,pi/4);
  } else {
    for(const s of sides) {
      block(edge,s*.568,1.258,.917,.536,.079,.084);
      jewel(edge,s*.679,1.258,.972,.101,.141,.053);
    }
    block(dark,0,1.218,.933,.535,.76,.092,.064);
    block(gold,0,1.218,.973,.466,.674,.136,.066);
    disc(edge,0,1.233,1.032,.366,.1,12);
    disc(deep,0,1.233,1.105,.282,.072,12);
    ring(gold,0,1.233,1.134,.29,.021);
    for(let j=0;j<4;j++) {
      const a=j*pi/2;
      const pt=jewel(edge,Math.cos(a)*.17,1.233+Math.sin(a)*.17,1.171,.158,.076,.034);
      pt.rotation.z=a;
    }
    jewel(gem,0,1.233,1.204,.137,.17,.067);
    ring(edge,0,2.061,0,.27,.044,"y");
    disc(leather,0,2.076,0,.19,.067,12,"y");
  }
  // Merge by material, maintaining independent transforms around the hinge.
  for(const group of [box,lid]) {
    const batches=new Map();
    for(const node of group.children) {
      const geo=node.geometry.index ? node.geometry.toNonIndexed() : node.geometry;
      geo.deleteAttribute("uv");
      node.updateMatrix();
      geo.applyMatrix4(node.matrix);
      if(group===lid)geo.translate(0,-anchor.y,-anchor.z);
      if(!batches.has(node.material))batches.set(node.material,[]);
      batches.get(node.material).push(geo);
    }
    group.clear();
    for(const [material,pieces] of batches)group.add(new T.Mesh(mergeVertices(mergeGeometries(pieces)),material));
  }
  lid.position.copy(anchor);
  const times=[0,.36,1.12,1.38,2.7,3.36,3.52,3.7,4.2];
  const values=[0,.028,-1.79,-1.65,-1.65,0,-.071,0,0].flatMap(a=>new T.Quaternion().setFromAxisAngle(new T.Vector3(1,0,0),a).toArray());
  const clip=new T.AnimationClip("Open", -1,[new T.QuaternionKeyframeTrack("Lid.quaternion",times,values)]);
  return {root,clip};
}

for(const kind of ["tide","astral","foundry"]) {
  const {root,clip}=chest(kind);
  const result=new Uint8Array(await new GLTFExporter().parseAsync(root,{binary:true,animations:[clip]}));
  const report=await validator.validateBytes(result);
  if(report.issues.numErrors) throw new Error(JSON.stringify(report.issues.messages.slice(0,3)));
  await writeFile(path.join(dir,kind+".glb"), result);
  console.log(kind,result.length,report.info.totalTriangleCount,report.issues.numWarnings);
}
