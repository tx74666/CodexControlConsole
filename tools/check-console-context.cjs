// Run with node tools/check-console-context.cjs [path to installed _internal].
// All network, clipboard and file deletion operations stay within the test fixture.
const assert = require("node:assert/strict");
const path = require("node:path");
const fs = require("node:fs");
const {chromium} = require("playwright");
const assets = path.resolve(process.argv[2] || path.join(__dirname,".."));
const url = "http://127.0.0.1:49877";
const rows = ["First","Second","Third"].map((title,i)=>({
  id:String(i+1).repeat(32), title, section:"featured", published:true, body:"Original " + title, date:"2026-12-27"
}));
const journal = {entries:rows, revision:"revision-1", target:"local"};
const menu = ".cc-context-menu";
const writes = [], dialogs = [], errors = [];

async function run(browser) {
  const page = await browser.newPage({viewport:{width:1230,height:820}, serviceWorkers:"block"});
  page.setDefaultTimeout(6000);
  page.on("dialog", async d => { dialogs.push(d.type()); await d.dismiss(); });
  page.on("pageerror", e=>errors.push(e.message));
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,"clipboard",{value:{
      writeText:async value=>{window.copied=value;},readText:async()=>"中文 pasted"
    }});
    const exec = document.execCommand.bind(document);
    document.execCommand = (name,...args)=>{
      if (name !== "copy" && name !== "cut") return exec(name,...args);
      const field = document.activeElement;
      window.copied = field.value.slice(field.selectionStart,field.selectionEnd);
      return name === "copy" || exec("delete");
    };
  });
  await page.route("**/*",route=>{
    const req=route.request(), link=new URL(req.url()), p=link.pathname;
    if (link.origin!==url) return route.abort();
    if (p==="/api/randomrealm/journal" && req.method()==="GET") return route.fulfill({json:journal});
    if (p==="/api/randomrealm/journal/save") {
      const draft=req.postDataJSON();
      writes.push([p,draft]);
      return route.fulfill({json:{...journal,entries:draft.entries,revision:"revision-2"}});
    }
    if (p==="/api/randomrealm/journal/publish") writes.push([p]);
    if (p==="/api/music/delete" || p==="/api/wallpapers/delete") {
      writes.push([p,req.postDataJSON()]);
      return route.fulfill({json:{ok:true,tracks:[],libraries:[],wallpapers:[]}});
    }
    if (p.startsWith("/api/")||req.method()!=="GET") return route.abort();
    const file = path.resolve(assets, "." + (["/randomrealm.html","/music.html","/wallpaper.html","/workspace.html"].includes(p)?"/index.html":p));
    if (!file.startsWith(assets+path.sep)||!fs.existsSync(file)) return route.abort();
    return route.fulfill({path:file});
  });
  const visit = p=>page.goto(url+p,{waitUntil:"load"});
  const get = sel=>page.locator(sel);
  const action = key=>get(menu+' [data-action="'+key+'"]');
  const right = async (loc,position)=>{
    await loc.click({button:"right",position});
    await get(menu).waitFor();
    const box=await get(menu).boundingBox();
    assert.ok(box.x>=0 && box.y>=0 && box.x+box.width<=1230 && box.y+box.height<=820);
  };
  const snap = async name=>{
    if (process.env.CONSOLE_TEST_ARTIFACTS) await page.screenshot({path:path.join(process.env.CONSOLE_TEST_ARTIFACTS, name+".png")});
  };
  try {
    await visit("/randomrealm.html?edition=public");
    const cards=get(".lj-entries button"), title=get(".lj-title"), body=get(".lj-body");
    await get("#lobbyJournal summary").click();
    await get(".lj-tabs button").nth(2).click();
    await body.fill("Unsaved text");
    await body.evaluate(e=>e.setSelectionRange(0,7));
    await right(body,{x:22,y:25});
    await snap("journal-menu");
    assert.equal(await get(".lj-delete").count(),0);
    await action("copy").click();
    assert.equal(await page.evaluate(()=>window.copied),"Unsaved");
    await right(body,{x:22,y:25});
    await action("paste").click();
    await page.waitForFunction(()=>document.querySelector(".lj-body").value==="中文 pasted text");
    await right(body);
    await action("undo").click();
    assert.equal(await body.inputValue(),"Unsaved text");
    await right(cards.nth(1));
    await action("copyEntry").click();
    assert.equal(await page.evaluate(()=>window.copied),"Second\n\nOriginal Second");
    await right(cards.nth(1));
    await snap("journal-row");
    await action("delete").click();
    assert.equal(await cards.count(),2);
    assert.equal(await body.inputValue(),"Unsaved text");
    assert.equal(await title.inputValue(),"First");
    assert.deepEqual(dialogs,[]);
    assert.deepEqual(writes,[]);
    await get(".lj-undo").click();
    assert.deepEqual(await cards.locator("strong").allTextContents(),["First","Second","Third"]);
    await right(title);
    await action("up").click();
    assert.equal(await cards.first().locator("strong").innerText(),"Second");
    await right(body);
    await action("delete").click();
    assert.equal(await cards.count(),2);
    assert.equal(await title.inputValue(),"First");
    await cards.first().press("Shift+F10");
    await action("delete").waitFor();
    await page.keyboard.press("Escape");
    assert.ok(await get(menu).isHidden());
    await page.reload();
    await get("#lobbyJournal summary").click();
    await body.waitFor();
    assert.equal(await body.inputValue(),"Unsaved text");
    assert.equal(await cards.count(),2);
    await get(".lj-save").click();
    await page.waitForFunction(()=>document.querySelector(".lj-unsaved").hidden);
    assert.equal(writes.length,1);
    assert.deepEqual(writes[0][1].entries.map(r=>r.title),["First","Third"]);
    assert.equal(writes[0][1].entries[0].body,"Unsaved text");
    await page.evaluate(()=>document.documentElement.lang="zh-CN");
    await right(body);
    assert.equal(await action("delete").innerText(),"删除文章");
    await page.keyboard.press("Escape");
    console.log("PASS targeted journal delete, undo, reordering, copy, paste, text undo, keyboard, draft reload, save without release");
    for (const music of [false,true]) {
      await visit(music?"/music.html?edition=public":"/wallpaper.html?edition=public");
      const kind=music?"music":"wallpapers";
      await page.evaluate(music=>{
        const item={name:"Fixture",size:1000,path:"fixture",url:"/codex-resource-icon-32.png"};
        if (music) document.querySelector("#musicDock").replaceChildren(createTrackCard(item));
        else {wallpapers=[item]; renderWallpapers();}
      }, music);
      const card=get(music?".track-card":".wallpaper-card").first();
      await right(card);
      assert.equal(await card.locator(".delete-track-button,.delete-wallpaper-button,.delete-popover").count(),0);
      await page.keyboard.press("Escape");
      const count=writes.length;
      await right(card);
      assert.equal(writes.length,count);
      await Promise.all([page.waitForResponse(url+"/api/"+kind+"/delete"),action("delete").click()]);
      assert.deepEqual(writes[count],["/api/"+kind+"/delete",{path:"fixture"}]);
    }
    assert.equal(writes.length,3);
    assert.deepEqual(dialogs,[]);
    console.log("PASS wallpaper and track actions only delete after the explicit menu command");
    assert.deepEqual(errors,[]);
    for (const p of ["/index.html","/workspace.html","/reader.html","/resources.html","/subscription.html","/image-manager.html?embed=steamwork"]) {
      await visit(p);
      await page.waitForFunction(()=>!!window.ConsoleContext);
      assert.ok(await page.evaluate(()=>{
        function blocked(el) {
          return !el.dispatchEvent(new MouseEvent("contextmenu",{bubbles:true,cancelable:true,clientX:1210,clientY:800}));
        }
        const input=document.createElement("textarea");
        document.body.append(input);
        input.focus();
        return blocked(document.body) && blocked(input) && !!document.querySelector(".cc-context-menu");
      }),p);
      await page.keyboard.press("Escape");
      assert.ok(await get(menu).isHidden());
    }
    console.log("PASS page, editor and embedded document native-menu suppression");
  } catch (err) {
    console.error("Page errors", errors.slice(0,5), "dialogs", dialogs);
    await snap("context-failure").catch(()=>{});
    throw err;
  } finally { await page.close(); }
}
(async()=>{
  const browser=await chromium.launch({channel:"msedge",headless:true,args:["--mute-audio"]});
  try {await run(browser);} finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
