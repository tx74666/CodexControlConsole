// Real paired phone handler, isolated history and fake OpenAI transport.
const assert = require("node:assert/strict");
const {chromium} = require("playwright");
const {spawn} = require("node:child_process");
const path = require("node:path");
const rl = require("node:readline");
const root = path.resolve(__dirname,"..");
const server = spawn(process.env.CONSOLE_TEST_PYTHON || "python", ["-B","-u","-c",String.raw`
import runpy, json,sys,base64
from pathlib import Path
check=runpy.run_path("tools/check-mobile-dialogue-http.py")["MobileDialogueHttpChecks"]()
from console_ai import desktop_ai
from workflow_models import WorkflowModels
check.setUp()
try:
    host=check.companion
    host.app_dir=Path(sys.argv[1]).resolve()
    host.version=json.loads((host.app_dir/"app-manifest.json").read_text(encoding="utf8"))["version"]
    adapter=check.service.models=WorkflowModels(check.root/"private")
    calls=[]
    def provider(profile,key,route,body=None,*args,**kwargs):
        if route=="models": return {"data":[{"id":"gpt-6.3-astra"}]}
        if route=="audio/transcriptions": return {"text":"嗯，语音计划"}
        assert route=="responses"
        calls.append(route)
        return {"output":[{"type":"message","content":[{"type":"output_text","text":"来自 API 的回复"}]}],
                "usage":{"input_tokens":100,"output_tokens":10}}
    adapter._request=provider
    setup={"key":"test-only-secret","revision":""}
    desktop_ai(adapter,"catalog",setup)
    desktop_ai(adapter,"save",{**setup,"model":"gpt-6.3-astra","effort":"max","limit":16384})
    print(json.dumps({"url":check.origin,"code":host.state(False)["pairingCode"],"png":base64.b64encode(check.png).decode()}))
    sys.stdin.readline()
finally:
    check.tearDown()
`,path.resolve(process.argv[2]||root)],{cwd:root,windowsHide:true,stdio:["pipe","pipe","inherit"]});
async function run() {
  const {url,code,png}=await new Promise((resolve,reject)=>{
    rl.createInterface({input:server.stdout}).once("line",s=>resolve(JSON.parse(s)));
    server.once("exit",()=>reject(Error("Fixture stopped")));
  });
  const browser=await chromium.launch({channel:"msedge",headless:true});
  const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true});
  const errors=[], sent=[];
  page.setDefaultTimeout(8000);
  page.on("pageerror",e=>errors.push(e.message));
  page.on("request",r=>{if(r.url().endsWith("/assistant/chat-send")) sent.push(r.url());});
  const capture=async name=>{if(process.env.CONSOLE_TEST_ARTIFACTS) await page.screenshot({path:path.join(process.env.CONSOLE_TEST_ARTIFACTS,name+".png")});};
  await page.addInitScript(()=>{
    Object.defineProperty(navigator,"mediaDevices",{value:undefined});
    Object.defineProperty(crypto,"randomUUID",{value:undefined});
  });
  try {
    await page.goto(url+"/mobile.html?workView=plan");
    await page.locator("#pairRemember").uncheck();
    await page.locator("#pairCode").fill(code);
    await page.locator("#pairSubmit").click();
    await page.locator("#planText").waitFor();
    await page.locator("#planFiles").setInputFiles({name:"ref.png",mimeType:"image/png",buffer:Buffer.from(png,"base64")});
    await page.locator('#phonePlanInbox input[accept="audio/*"]').setInputFiles({name:"memo.wav",mimeType:"audio/wav",buffer:Buffer.concat([Buffer.from("RIFF"),Buffer.alloc(300)])});
    await page.locator("#planVoiceError button").first().click();
    await page.waitForFunction(()=>document.querySelector("#planText").value==="语音计划");
    await page.locator("#planSave").click();
    await page.locator("#planToast").waitFor();
    await page.waitForFunction(()=>document.querySelector("#planList img")?.naturalWidth>0);
    await capture("phone-plan");
    assert.equal(sent.length,0);
    await page.locator('button[data-work-view="api"]').first().click();
    await page.locator("#phoneApiPrompt").fill("问一个问题");
    await page.locator("#phoneApiSend").click();
    await page.locator(".phone-api-answer").waitFor();
    assert.equal(await page.locator(".phone-api-answer").innerText(),"来自 API 的回复");
    await capture("phone-api");
    await page.locator("#phoneApiPrompt").fill("未发送");
    await page.locator('button[data-work-view="plan"]').click();
    await page.getByText("语音计划",{exact:true}).first().waitFor();
    await page.locator('button[data-work-view="api"]').click();
    await page.waitForFunction(()=>!document.querySelector("#phoneApiRefresh").disabled);
    assert.equal(await page.locator("#phoneApiPrompt").inputValue(),"未发送");
    await page.locator('button[data-work-view="dialogue"]').click();
    await page.locator(".dialogue-more summary:visible").first().click();
    await page.locator(".dialogue-more[open]").getByText("ChatGPT API",{exact:true}).click();
    await page.locator("#phoneApiPanel").waitFor();
    assert.equal(sent.length,1);
    assert.deepEqual(errors,[]);
    console.log("PASS paired 390px phone · voice file + image · Plan persistence · one API send · draft · menu");
  } catch(e) { console.error(errors, await page.locator("body").innerText().then(s=>s.slice(0,400)));await capture("phone-error");throw e; }
  finally {await browser.close();}
}
run().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>server.stdin.end());
