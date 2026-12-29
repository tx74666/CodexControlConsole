// Real paired phone handler, isolated history and fake OpenAI transport.
const assert = require("node:assert/strict");
const {chromium} = require("playwright");
const {spawn} = require("node:child_process");
const path = require("node:path");
const rl = require("node:readline");
const root = path.resolve(__dirname,"..");
const appDir = process.argv[2]==="--app-dir" ? process.argv[3] : process.argv[2] || root;
assert.ok(appDir,"Pass a directory after --app-dir");
const server = spawn(process.env.CONSOLE_TEST_PYTHON || "python", ["-B","-u","-c",String.raw`
import runpy, json,sys,base64
from pathlib import Path
check=runpy.run_path("tools/check-mobile-dialogue-http.py")["MobileDialogueHttpChecks"]()
from console_ai import desktop_ai
from transfer_store import TransferStore
from workflow_models import WorkflowModels
check.setUp()
try:
    host=check.companion
    host.transfer_store=TransferStore(lambda: None,check.root/"transfer")
    host.app_dir=Path(sys.argv[1]).resolve()
    host.version=json.loads((host.app_dir/"app-manifest.json").read_text(encoding="utf8"))["version"]
    adapter=check.service.models=WorkflowModels(check.root/"private")
    calls=[]
    def provider(profile,key,route,body=None,*args,**kwargs):
        if route=="models": return {"data":[{"id":"gpt-6.3-astra"}]}
        if route=="audio/transcriptions": return {"text":"嗯，语音计划"}
        assert route=="responses" and len(calls)<3
        calls.append(route)
        return {"output":[{"type":"message","content":[{"type":"output_text","text":"来自 API 的回复"}]}],
                "usage":{"input_tokens":100,"output_tokens":10}}
    adapter._request=provider
    setup={"key":"test-only-secret","revision":""}
    desktop_ai(adapter,"catalog",setup)
    state=desktop_ai(adapter,"save",{**setup,"model":"gpt-6.3-astra","effort":"max","limit":16384})
    print(json.dumps({"url":check.origin,"code":host.state(False)["pairingCode"],"png":base64.b64encode(check.png).decode()}))
    for command in sys.stdin:
        def chat(action,**args):
            return desktop_ai(adapter,"chat-"+action,{"revision":state["revision"],**args})
        first=chat("index")["chats"][0]
        assert chat("read",id=first["id"])["turns"][0]["prompt"]=="问一个问题"
        chat("send",id=first["id"],version=first["version"],kind="send",prompt="来自电脑的追问")
        second=chat("new")["current"]
        chat("send",id=second["id"],version=second["version"],kind="send",prompt="桌面新建的对话")
finally:
    check.tearDown()
`,path.resolve(appDir)],{cwd:root,windowsHide:true,stdio:["pipe","pipe","inherit"]});
async function run() {
  const {url,code,png}=await new Promise((resolve,reject)=>{
    rl.createInterface({input:server.stdout}).once("line",s=>resolve(JSON.parse(s)));
    server.once("exit",()=>reject(Error("Fixture stopped")));
  });
  const browser=await chromium.launch({channel:"msedge",headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,serviceWorkers:"block"});
  await page.route("**/*",route=>new URL(route.request().url()).origin===url ? route.continue() : route.abort());
  const errors=[], sent=[];
  const interrupt = process.env.CONSOLE_TEST_INTERRUPTED_DELIVERY === "1";
  const loseReceipt = pattern => page.route(pattern, async route => {
    assert.equal(new URL(route.request().url()).origin, url);
    const reply = await route.fetch({maxRedirects:0, maxRetries:0});
    assert.equal(reply.ok(), true);
    await route.abort("connectionreset");
  }, {times:1});
  page.setDefaultTimeout(8000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(r.url().endsWith("/assistant/chat-send")) sent.push(r.url());});
  const capture=async name=>{if(process.env.CONSOLE_TEST_ARTIFACTS) await page.screenshot({path:path.join(process.env.CONSOLE_TEST_ARTIFACTS,name+".png")});};
  const panels={api:"#phoneApiPanel",plan:"#phonePlanInbox",music:"#musicPanel",transfer:"#transferPanel",more:"#morePanel"};
  const labels=["ChatGPT","Plan","音乐","互传","更多"];
  const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
  async function selected(tab,panel=panels[tab]) {
    await page.locator(panel).waitFor();
    await page.locator("#bottomNav").waitFor();
    await settle();
    const width=page.viewportSize().width;
    const buttons=await page.locator("#bottomNav button[data-tab]").evaluateAll(nodes=>nodes.map(node=>{
      const clone=node.cloneNode(true);
      clone.querySelectorAll("svg,[aria-hidden=true]").forEach(icon=>icon.remove());
      const {left,right,top,bottom,height}=node.getBoundingClientRect();
      return {tab:node.dataset.tab,label:clone.textContent.trim(),pressed:node.getAttribute("aria-pressed")==="true",
        left,right,top,bottom,height,clipped:node.scrollWidth>node.clientWidth+1};
    }));
    assert.deepEqual(buttons.map(b=>b.tab),Object.keys(panels));
    assert.deepEqual(buttons.map(b=>b.label),labels);
    assert.deepEqual(buttons.filter(b=>b.pressed).map(b=>b.tab),[tab]);
    for(const [i,b] of buttons.entries()) {
      assert.ok(b.left>=(buttons[i-1]?.right || 0)-1 && b.right<=width+1 && b.height>=44 &&
        b.top>=0 && b.bottom<=page.viewportSize().height+1 && !b.clipped, JSON.stringify({width,panel,b}));
    }
    const overflow=await page.locator(panel).evaluate(node=>[document.documentElement,node,document.getElementById("bottomNav")]
      .filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>[n.id||n.tagName,n.scrollWidth,n.clientWidth]));
    assert.deepEqual(overflow,[],panel+" at "+width+"px");
  }
  async function go(tab) {
    await page.locator('#bottomNav button[data-tab="'+tab+'"]').click();
    await selected(tab);
    if(tab==="api") await page.waitForFunction(()=>!document.querySelector("#phoneApiRefresh").disabled);
  }
  // Emulate a shortened viewport while an input has focus. Controls must
  // still be reachable together, with neither hidden under the bottom bar.
  async function keyboard(input,action,draft) {
    const size=page.viewportSize(), field=page.locator(input);
    await field.fill(draft);
    await page.setViewportSize({width:size.width,height:475});
    await page.locator(action).evaluate(node=>node.scrollIntoView({block:"center",behavior:"instant"}));
    await settle();
    assert.equal(await field.inputValue(),draft);
    assert.equal(await field.evaluate(node=>node===document.activeElement),true);
    const geometry=await page.evaluate(ids=>{
      const bar=document.getElementById("bottomNav").getBoundingClientRect();
      return ids.map(id=>{
        const node=document.querySelector(id), {top,bottom,left,right}=node.getBoundingClientRect();
        const visible=node.contains(document.elementFromPoint((left+right)/2,(top+bottom)/2));
        return {id,top,bottom,left,right,visible,edge:bar.height ? bar.top : innerHeight};
      });
    },[input,action]);
    for(const item of geometry) assert.ok(item.visible && item.top>=-1 && item.bottom<=item.edge+1 &&
      item.left>=-1 && item.right<=size.width+1,JSON.stringify({size,item}));
    if(size.width===320 && input==="#phoneApiPrompt") await capture("phone-api-keyboard-320");
    await field.blur();
    await page.setViewportSize(size);
    await settle();
  }
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,"mediaDevices",{value:undefined});
    Object.defineProperty(crypto,"randomUUID",{value:undefined});
  });
  try {
    await page.goto(url+"/mobile.html");
    await page.locator("#pairRemember").uncheck();
    await page.locator("#pairCode").fill(code);
    await page.locator("#pairSubmit").click();
    await selected("api");
    await page.waitForFunction(()=>!document.querySelector("#phoneApiRefresh").disabled);
    await capture("phone-api-default");
    assert.equal(await page.locator('meta[name="apple-mobile-web-app-status-bar-style"]').getAttribute("content"), "black");
    for (const selector of ["#appHeader", "#phoneApiPanel .phone-api-row", ".reader-toolbar"]) {
      const style = await page.locator(selector).first().evaluate(node => {
        const css = getComputedStyle(node);
        return [css.backgroundColor, css.backdropFilter];
      });
      assert.deepEqual(style, ["rgb(17, 23, 36)", "none"], selector);
    }
    await page.goto(url+"/mobile.html?workView=plan");
    await selected("plan");
    await page.locator("#planText").waitFor();
    const shots = Array.from({length:2},()=>({name:"image.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")}));
    await page.locator("#planFiles").setInputFiles(shots);
    await page.waitForFunction(()=>document.querySelectorAll("#planPreviews img").length===2);
    await page.locator('#phonePlanInbox input[accept="audio/*"]').setInputFiles({name:"memo.wav",mimeType:"audio/wav",buffer:Buffer.concat([Buffer.from("RIFF"),Buffer.alloc(300)])});
    await page.locator("#planVoiceError button").first().click();
    await page.waitForFunction(()=>document.querySelector("#planText").value==="语音计划");
    if (interrupt) {
      await page.evaluate(()=>window.dispatchEvent(new Event("offline")));
      await page.locator("#offlineScreen").waitFor();
      await page.evaluate(()=>window.dispatchEvent(new Event("online")));
      await selected("plan");
      assert.equal(await page.locator("#planText").inputValue(),"语音计划");
      assert.equal(await page.locator("#planPreviews img").count(),2);
      await loseReceipt("**/plan/capture");
      await page.locator("#planSave").click();
      await page.getByRole("button",{name:"重试保存"}).waitFor();
      assert.equal(await page.locator("#planText").inputValue(),"语音计划");
      assert.equal(await page.locator("#planPreviews img").count(),2);
    }
    await page.locator("#planSave").click();
    await page.locator("#planToast").waitFor();
    await page.waitForFunction(()=>document.querySelector("#planList img")?.naturalWidth>0);
    assert.equal(await page.locator("#planList details").count(),1);
    await capture("phone-plan");
    await page.locator("#planList details summary").first().click();
    await page.waitForFunction(()=> {
      const images = [...document.querySelectorAll("#planList details[open] .plan-gallery img")];
      return images.length === 2 && images.every(img => img.naturalWidth > 0);
    });
    assert.deepEqual(await page.locator("#planList details[open] .plan-actions button").allTextContents(),["复制文字"]);
    await page.locator("#phonePlanTools summary").click();
    await page.locator("#tasksPanel").waitFor();
    await page.locator("#phonePlanTools summary").click();
    assert.equal(await page.locator("[data-work-view]:not(body),[data-open-work],#phoneWorkIdeas,#phoneDialoguePanel,#phoneCodexWorkPanel,#phoneConversationsPanel,#phoneWorkflowDetails").count(),0);
    assert.deepEqual(await page.evaluate(()=>performance.getEntriesByType("resource").map(r=>new URL(r.name).pathname)
      .filter(name=>/^\/(workflow-panel|incubator-panel|codex-work-panel|conversations-panel|mobile-dialogue)\.js$/.test(name))),[]);
    assert.equal(sent.length,0);
    await go("api");
    assert.equal(await page.locator("#planToast").isVisible(),false,"Plan toast covered ChatGPT after switching tabs");
    await page.locator("#phoneApiPrompt").fill("问一个问题");
    if (interrupt) await loseReceipt("**/assistant/chat-send");
    await page.locator("#phoneApiSend").click();
    await page.locator(".phone-api-answer").waitFor();
    assert.equal(await page.locator(".phone-api-answer").innerText(),"来自 API 的回复");
    await capture("phone-api");
    await page.locator("#phoneApiPrompt").fill("手机本地草稿");
    await page.evaluate(()=>window.firstTurn=document.querySelector(".phone-api-answer"));
    server.stdin.write("desktop\n");
    await page.getByText("来自电脑的追问",{exact:true}).waitFor({timeout:15000});
    assert.ok(await page.evaluate(()=>window.firstTurn===document.querySelector(".phone-api-answer")));
    assert.equal(await page.locator("#phoneApiPrompt").inputValue(),"手机本地草稿");
    await page.locator("#phoneApiHistory").click();
    await page.locator("#phoneApiChats button").filter({hasText:"桌面新建的对话"}).waitFor({timeout:12000});
    await capture("phone-chat-history");
    await page.locator("#phoneApiSearch").fill("桌面");
    assert.equal(await page.locator("#phoneApiChats button").count(),1);
    await page.locator("#phoneApiChats button").click();
    await page.locator("#phoneApiLog").getByText("桌面新建的对话",{exact:true}).waitFor();
    assert.equal(await page.locator("#phoneApiPrompt").inputValue(),"");
    await page.locator("#phoneApiHistory").click();
    await page.locator("#phoneApiChats button").filter({hasText:"问一个问题"}).click();
    await page.waitForFunction(()=>document.querySelector("#phoneApiPrompt").value==="手机本地草稿");
    for(const width of [390,320]) {
      await page.setViewportSize({width,height:width===390?844:640});
      await selected("api");
      await keyboard("#phoneApiPrompt","#phoneApiSend","未发送");
      await go("plan");
      await page.getByText("语音计划",{exact:true}).first().waitFor();
      await keyboard("#planText","#planSave","未保存的计划");
      await go("api");
      assert.equal(await page.locator("#phoneApiPrompt").inputValue(),"未发送");
      await go("music");
      if(width===390) await capture("phone-music");
      await go("transfer");
      if(width===390) await capture("phone-transfer");
      await go("more");
      await capture("phone-more-"+width);
      assert.equal(await page.locator('#morePanel button[data-work-view]').count(),0);
      await go("api");
      await page.locator("#phoneApiHistory").click();
      await page.locator("#phoneApiDrawer[open]").waitFor();
      assert.equal(await page.locator("#phoneApiDrawer [data-open-work]").count(),0);
      await page.locator("#phoneApiClose").click();
      await go("more");
      await page.locator("#openDocuments").click();
      await selected("more","#documentsPanel");
      await go("api");
      assert.equal(await page.locator("#phoneApiPrompt").inputValue(),"未发送");
      await go("plan");
      assert.equal(await page.locator("#planText").inputValue(),"未保存的计划");
      await go("api");
      assert.equal(await page.locator("#phoneApiPrompt").inputValue(),"未发送");
    }
    for(const [old,tab] of Object.entries({ideas:"plan",agents:"plan",workflow:"plan",dialogue:"api",conversations:"api"})){
      await page.goto(url+"/mobile.html?tab=work&workView="+old);
      await selected(tab);
      assert.equal(await page.locator("body").getAttribute("data-work-view"),tab);
    }
    assert.equal(sent.length,1);
    if (interrupt) console.log("PASS reconnect with Plan draft, lost Plan receipt + retry, lost ChatGPT receipt without duplicate send");
    assert.deepEqual(errors,[]);
    console.log("PASS paired 390/320px · default ChatGPT and Plan deep link · five tabs · keyboard layout · documents · retired links · Plan voice + image · one API send · drafts");
  } catch(e) { console.error(errors, await page.locator("body").innerText().then(s=>s.slice(0,400)));await capture("phone-error");throw e; }
  finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.stdin.end());
