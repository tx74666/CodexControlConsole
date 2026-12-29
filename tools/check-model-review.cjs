// Serve desktop assets on an isolated loopback handler with disposable workflow storage.
const assert = require("node:assert/strict");
const { chromium } = require("playwright");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");
const path = require("node:path");
const root = path.resolve(__dirname, "..");
const assets = path.resolve(process.argv[2] || root);
const server = spawn(process.env.CONSOLE_TEST_PYTHON || "python", ["-B", "-u", "-c", String.raw`
import runpy, sys, threading
from pathlib import Path
check = runpy.run_path("tools/check-workflow-desktop.py")["DesktopWorkflowChecks"]
check.setUpClass()
try:
    desktop = check.desktop
    desktop.APP_DIR = Path(sys.argv[1])
    desktop.ConsoleHandler.log_message = lambda *args: None
    with desktop.ConsoleHTTPServer(("127.0.0.1", 0), desktop.ConsoleHandler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        print("ORIGIN http://127.0.0.1:" + str(server.server_port))
        sys.stdin.readline()
        server.shutdown()
    with check.imported_workflow._db() as db:
        for table in ("jobs", "idea_dispatches"):
            assert db.execute("SELECT count(*) FROM " + table).fetchone()[0] == 0
finally:
    check.tearDownClass()
`, assets], { cwd: root, windowsHide: true, stdio: ["pipe", "pipe", "inherit"] });
const origin = new Promise((resolve, reject) => {
  createInterface({input: server.stdout}).on("line", value => {
    if (value.startsWith("ORIGIN ")) resolve(value.slice(7));
  });
  server.once("exit", () => reject(Error("Fixture closed")));
});
server.on("exit", code => { if (code) process.exitCode = 1; });

const fs = require("node:fs");
const output=process.env.CONSOLE_TEST_ARTIFACTS;
const prefix="/api/randomrealm/model-review";
async function main(browser,url) {
  const page=await browser.newPage({viewport:{width:1250,height:1000}, acceptDownloads:true});
  const errors=[],external=[],requests=[];
  page.setDefaultTimeout(16000);
  page.on("pageerror",err=>{errors.push(err.message);console.log(err.message);});
  page.on("console",m=>{if(m.type()==="warning"&& !m.text().includes("GPU stall"))console.log(m.text().slice(0,140));});
  page.on("response",r=>{if(r.url().includes("model-review") && r.status()>=400 && r.status()!==409)console.log(r.status(),r.url());});
  await page.route("**/*",async route=>{
    const req=route.request(),target=new URL(req.url());
    if(target.origin!==url){
      if(target.hostname==="test-candidate.invalid")external.push(req.url());
      return route.abort();
    }
    if(target.pathname.startsWith(prefix)||target.pathname.startsWith("/model-review/")) {
      requests.push(target.pathname);
      return route.continue();
    }
    if(target.pathname.startsWith("/api/"))return route.abort();
    if(req.method()!=="GET")return route.abort();
    return route.continue();
  });
  const rootEl=page.locator("#modelReview"), el=key=>rootEl.locator('[data-id="'+key+'"]');
  const tab=key=>rootEl.locator('[data-tab="'+key+'"]');
  const card=key=>rootEl.locator('[data-key="'+key+'"]');
  const screenshot=async(name,full=false)=>{
    if(output)await (full?page:rootEl).screenshot({path:path.join(output,"model-"+name+".png"),animations:"disabled",timeout:8000});
  };
  const catalog=async()=> (await (await page.request.get(url+prefix,{headers:{"X-Model-Review":"1"}})).json()).models;
  const rendered=async()=>{
    await page.waitForFunction(()=>document.querySelector('#modelReview [data-id="stats"]').textContent.match(/triangles|三角面/));
    await el("loading").waitFor({state:"hidden"});
    await page.waitForTimeout(240);
  };
  const language=async (lang,theme="dark")=>page.evaluate(([l,t])=>{
    document.documentElement.lang=l;document.documentElement.dataset.theme=t;
  },[lang,theme]);
  try {
    assert.equal((await page.request.get(url+prefix)).status(),403);
    await page.goto(url+"/randomrealm.html",{waitUntil:"domcontentloaded"});
    await rootEl.waitFor();
    await language("zh-CN");
    assert.equal(requests.filter(r=>r.endsWith("three-bundle.js")).length,0);
    await rootEl.locator(".mr-drawer > summary").click();
    await rendered();
    await rootEl.locator(".mr-card img").nth(2).waitFor();
    await screenshot("examples");
    await el("compare").click();
    await el("pair").waitFor();
    await rendered();
    await screenshot("compare");
    await el("seek").evaluate(e=>{e.value="500";e.dispatchEvent(new Event("input"));});
    await page.waitForTimeout(300);
    await screenshot("open");
    await el("play").click();
    await page.waitForFunction(()=>document.querySelector('#modelReview [data-id="seek"]').value!=="500");
    await el("play").click();
    await el("compare").click();
    await rendered();
    await el("add").click();
    await el("notes").waitFor();
    await rendered();
    await el("notes").fill("喜欢铜边，开盖最好慢一点。");
    await rootEl.locator(".mr-stars button").nth(3).click();
    await rootEl.locator(".mr-info summary").click();
    await rootEl.locator('[data-field="group"]').fill("地下城 · 奖励");
    await el("mark").click();
    await el("export").waitFor();
    await rendered();
    const [row]=await catalog();
    assert.equal(row.status,"ready");assert.equal(row.rating,4);assert.match(row.notes,/铜边/);
    assert.match(row.group,/奖励/);
    await screenshot("shortlist");
    await language("en","light");
    await screenshot("light");
    console.log("PASS animation, compare, ratings, notes, group, shortlist");

    const exported=page.waitForEvent("download");
    await el("export").click();
    const manifest=JSON.parse(fs.readFileSync(await (await exported).path(),"utf-8"));
    assert.deepEqual(manifest.models,[row]);
    await rootEl.locator(".mr-info summary").click();
    const original=page.waitForEvent("download");
    await el("download").click();
    const originalBytes=fs.readFileSync(await (await original).path());
    assert.ok(originalBytes.equals(fs.readFileSync(path.join(assets,"model-review/demos/tide.glb"))));
    await page.goto(url+"/randomrealm.html?panel=models",{waitUntil:"domcontentloaded"});
    await language("zh-CN");await rendered();
    assert.equal(await el("notes").inputValue(),row.notes);
    assert.equal(await rootEl.locator(".mr-stars .filled").count(),4);
    const obj=Buffer.from("v 0 0 0\nv 3 0 0\nv 0 3 0\nf 1 2 3\n");
    const fixture=(name,buffer)=>({name,buffer,mimeType:"application/octet-stream"});
    const sample=key=>fs.readFileSync(path.join(assets,"model-review","demos",key+".glb"));
    const waitCount=async (key,n)=>page.waitForFunction(([key,n])=>{
      const b=document.querySelector('#modelReview [data-tab="'+key+'"]');
      return b&&!b.disabled&&b.lastChild.textContent===String(n);
    },[key,n]);
    const fake=Buffer.from(JSON.stringify({asset:{version:"2.0"},buffers:[{uri:"https://test-candidate.invalid/mesh.bin",byteLength:80}],meshes:[{}]}));
    await el("picker").setInputFiles([
      fixture("太空匣.GLB",sample("astral")),fixture("original.glb",sample("tide")),
      fixture("test.obj",obj),fixture("broken.glb",Buffer.from("xxx")),fixture("external.gltf",fake)
    ]);
    await waitCount("pending",2);
    const receipt=await el("message").textContent();
    assert.match(receipt,/broken.glb/);assert.match(receipt,/external.gltf/);assert.match(receipt,/保留原评审/);
    const library=await catalog(),astral=library.find(r=>r.filename==="太空匣.GLB");
    assert.equal(library.length,3);assert.ok(astral);
    assert.deepEqual(library.find(r=>r.id===row.id),row);
    await rendered();
    await el("compare").click();await el("pair").waitFor();await rendered();
    await el("other").selectOption(row.id);
    await rendered();
    await el("swap").click();
    await page.waitForFunction(()=>document.querySelector('#modelReview [data-id="title"]').textContent.includes("潮汐"));
    await rendered();
    assert.equal(await el("other").inputValue(),astral.id);
    await el("clay").click();await el("light").click();await el("spin").click();
    await page.waitForTimeout(250);await el("spin").click();
    await el("wire").click();await el("bg").click();
    await el("original").click();await el("reset").click();
    await el("expand").click();
    await page.waitForFunction(()=>!!document.fullscreenElement||document.querySelector("#modelReview .mr-stage.large"));
    await el("expand").click();
    const choose=page.waitForEvent("filechooser");
    await el("other").selectOption("choose");
    await (await choose).setFiles(fixture("Ref only.glb",sample("foundry")));
    await page.waitForFunction(()=>document.querySelector('#modelReview [data-id="other"]').value==="local");
    await rendered();
    assert.equal((await catalog()).length,3);
    assert.ok(await el("swap").isHidden());
    assert.deepEqual(external,[]);
    await el("compare").click();
    await rendered();
    console.log("PASS deep link, reload, download, duplicate, mixed import, local reference, no remote fetch, swap, lighting, animation and fullscreen");
    await tab("pending").click();
    await card(astral.id).click();
    await rendered();
    await el("reject").click();await waitCount("rejected",1);
    await el("undo").click();await waitCount("rejected",0);
    assert.equal((await catalog()).find(r=>r.id===astral.id).status,"pending");
    await el("reject").click();await waitCount("rejected",1);
    await tab("rejected").click();
    await el("reject").click();await waitCount("pending",2);
    await el("search").fill("太空");
    assert.equal(await rootEl.locator(".mr-card").count(),1);
    await el("search").fill("");
    await rootEl.evaluate(root=>{
      const data=new DataTransfer();
      data.items.add(new File(["v 0 0 0\nv 3 0 0\nv 0 1 0\nf 1 2 3\n"],"test.obj"));
      root.dispatchEvent(new DragEvent("drop",{bubbles:true,cancelable:true,dataTransfer:data}));
    });
    await waitCount("pending",3);
    const withDrop=await catalog();
    assert.equal(withDrop.filter(row=>row.name==="test").length,2);
    await el("sort").click();
    await tab("ready").click();await rendered();
    await el("compare").click();await el("pair").waitFor();await rendered();
    await el("other").selectOption(astral.id);await rendered();
    await el("bg").click();await el("bg").click();await el("light").click();
    await el("seek").evaluate(e=>{e.value="500";e.dispatchEvent(new Event("input"));});
    await el("message").waitFor({state:"hidden"});await page.waitForTimeout(350);
    await screenshot("picked");
    for(const w of [920,790,392]) {
      await page.setViewportSize({width:w,height:1080});
      await page.waitForTimeout(250);await screenshot("layout-"+w);
      assert.equal(await rootEl.evaluate(e=>e.scrollWidth-e.clientWidth),0);
    }
    await page.setViewportSize({width:1250,height:1000});
    await rootEl.locator(".mr-drawer > summary").click();
    await page.waitForTimeout(1400);
    await rootEl.locator(".mr-drawer > summary").click();
    await rendered();
    console.log("PASS reject, undo, restore, search, same-name drop, layout and renderer reopen");
    const otherWindow=await page.request.post(url+prefix+"/review",{headers:{"X-Model-Review":"1"},data:{id:row.id,revision:row.revision,changes:{notes:"Other edit"}}});
    assert.equal(otherWindow.status(),200);
    await el("notes").fill("Keep this draft.");
    await rootEl.locator(".mr-message.error").waitFor();
    assert.match(await el("message").innerText(),/另一窗口/);
    await tab("pending").click();
    assert.equal(await el("notes").inputValue(),"Keep this draft.");
    assert.ok(await page.evaluate(()=>window.ModelReview.hasDraft()));
    page.once("dialog",d=>d.accept());
    await el("reload").click();
    await page.waitForFunction(()=>document.querySelector('#modelReview [data-id="notes"]').value==="Other edit");
    assert.ok(!await page.evaluate(()=>window.ModelReview.hasDraft()));
    console.log("PASS concurrent edit guard and explicit recovery");

    // Minimal, self-contained inputs exercise the remaining desktop loaders.
    const xyz=Buffer.from(new Float32Array([0,0,0,1,0,0,0,1,0]).buffer);
    const gltf=JSON.stringify({asset:{version:"2.0"},scene:0,scenes:[{nodes:[0]}],nodes:[{mesh:0}],
      meshes:[{primitives:[{attributes:{POSITION:0}}]}],
      buffers:[{uri:"data:application/octet-stream;base64,"+xyz.toString("base64"),byteLength:36}],
      bufferViews:[{buffer:0,byteOffset:0,byteLength:36}],accessors:[{bufferView:0,componentType:5126,
        count:3,type:"VEC3",min:[0,0,0],max:[1,1,0]}]});
    const stl="solid test\nfacet normal 0 0 1\nouter loop\nvertex 0 0 0\nvertex 1 0 0\nvertex 0 1 0\nendloop\nendfacet\nendsolid test\n";
    const fbx=[
      "; FBX 7.4.0 project file", "FBXHeaderExtension:  {", "\tFBXHeaderVersion: 1003", "\tFBXVersion: 7400","}",
      "Objects:  {",'\tGeometry: 10, "Geometry::Test", "Mesh" {',"\t\tVertices: *9 {","\t\t\ta: 0,0,0,1,0,0,0,1,0","\t\t}",
      "\t\tPolygonVertexIndex: *3 {","\t\t\ta: 0,1,-3","\t\t}","\t}",'\tModel: 20, "Model::Test", "Mesh" {',"\t\tVersion: 232","\t}","}",
      "Connections:  {",'\tC: "OO",10,20','\tC: "OO",20,0',"}",""
    ].join("\n");
    await el("picker").setInputFiles([fixture("tri.gltf",Buffer.from(gltf)),fixture("tri.stl",Buffer.from(stl)),fixture("tri.fbx",Buffer.from(fbx))]);
    await waitCount("pending",6);
    const types=new Set((await catalog()).map(item=>item.format));
    assert.deepEqual(types,new Set(["glb","obj","stl","fbx","gltf"]));
    await rendered();
    await language("en","light");
    await tab("demo").click();await rendered();
    await el("compare").click();await el("pair").waitFor();await rendered();
    await el("bg").click();
    await page.waitForTimeout(320);
    await screenshot("english");
    assert.ok((await rootEl.innerText()).includes("Compare"));
    console.log("PASS sample GLB, OBJ, FBX, embedded glTF and STL");

    assert.deepEqual(errors,[]);
  } catch(e){
    console.error("Review diagnostic",await rootEl.innerText({timeout:2000}).catch(()=>"").then(s=>s.slice(0,750)),requests.slice(-12));
    await screenshot("failure",true).catch(()=>{});
    throw e;
  } finally {await page.close();}
}
(async()=>{
  const url=await origin;
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--enable-unsafe-swiftshader"]});
  try { await main(browser,url); }finally{await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;}).finally(()=>server.stdin.end());
