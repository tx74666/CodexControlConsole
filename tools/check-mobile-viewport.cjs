// Offline layout checks using paired-page markup and simulated keyboard and safe-area sizes.
const {chromium} = require("playwright");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const root = process.argv[2] === "--app-dir" ? process.argv[3] : path.resolve(__dirname, "..");
const read = name => fs.readFileSync(path.join(root,name), "utf8");
const html = read("mobile.html").replace(/<script\b[^>]*>[\s\S]*?<\/script>|<link\b[^>]*>/gi, "");
const css = ["mobile.css","transfer-panel.css","mobile-dialogue.css"].map(read).join("\n")
  .replace(/env\(safe-area-inset-(\w+)(?:,[^)]+)?\)/g, "var(--test-$1,0px)");

async function test(page, width, height, top, bottom, side) {
  await page.setViewportSize({width,height});
  await page.setContent(html);
  await page.addStyleTag({content:css});
  for (const name of ["console-ai-voice.js","plan-inbox.js"]) await page.addScriptTag({content:read(name)});
  await page.evaluate(({top,bottom,side}) => {
    const el = id => document.getElementById(id);
    const root = document.documentElement;
    for (const [edge,n] of Object.entries({top,bottom,left:side,right:side})) root.style.setProperty("--test-"+edge,n+"px");
    document.body.dataset.phoneTab = "work";
    el("pairScreen").hidden = true;
    for (const id of ["appScreen","workPanel","bottomNav","phoneApiPanel"]) el(id).hidden = false;
    const notice = document.createElement("p");
    notice.className = "notice phone-update-notice";
    notice.textContent = "电脑已更新，编辑结束后将切换到新版。";
    el("main").prepend(notice);
    document.body.dataset.workView = "api";
    el("phoneApiLog").textContent = "模拟对话。".repeat(500);
    el("phoneApiInfo").textContent = "连接已中断，草稿已保留。";
    const retry = document.createElement("button");
    retry.textContent = "取回原文";
    el("phoneApiInfo").append(retry);
    el("phoneApiPrompt").value = "多行问题\n".repeat(10);
    el("phoneApiPrompt").style.height = "400px";
  },{top,bottom,side});
  for (const keyboard of [false,true,false]) {
    const visible = keyboard ? Math.floor(height*.54) : height;
    const geometry = await page.evaluate(({keyboard,visible,height}) => {
      const root = document.documentElement;
      root.toggleAttribute("data-phone-keyboard",keyboard);
      root.style.setProperty("--phone-keyboard", (height-visible)+"px");
      root.style.setProperty("--phone-view-height", visible+"px");
      const rect = selector => document.querySelector(selector).getBoundingClientRect().toJSON();
      return {rail:rect("#bottomNav"),button:rect("#bottomNav button"),input:rect("#phoneApiPrompt"),
        send:rect("#phoneApiSend"),head:rect("#phoneApiHistory"),log:rect("#phoneApiLog"),width:root.scrollWidth};
    },{keyboard,visible,height});
    const {rail,button,input,send,head,log} = geometry;
    const info = JSON.stringify({width,height,keyboard,geometry});
    if (keyboard) assert.equal(rail.height,0,info);
    else {
      assert.equal(rail.bottom,height,info);
      assert.ok(button.bottom <= height-bottom+1 && button.height >= 44,info);
    }
    assert.ok(geometry.width <= width+1 && head.top >= top && send.right <= width-side+1,info);
    assert.ok(input.height >= 44 && send.height >= 44 && input.bottom <= (keyboard ? visible : rail.top)+1,info);
    assert.ok(send.bottom <= (keyboard ? visible : rail.top)+1 && log.bottom <= input.top,info);
  }
  const plan = await page.evaluate(() => {
    const el = id => document.getElementById(id);
    document.body.dataset.workView = "plan";
    el("phoneApiPanel").hidden = true;
    el("phonePlanInbox").hidden = false;
    window.ConsolePlan.create(el("phonePlanInbox"),null,{phone:true});
    el("phonePlanInbox").querySelector(".plan-heading").append(el("phonePlanTools"));
    el("phonePlanTools").hidden = false;
    for(let i=0;i<4;i++) {
      const wrapper=document.createElement("div");
      wrapper.append(document.createElement("img"),document.createElement("button"));
      el("planPreviews").append(wrapper);
    }
    el("planError").textContent = "未能保存，已保留原文和图片。";
    return {width:document.documentElement.scrollWidth,
      buttons:["planAttach","planDictate","planSave"].map(id=>el(id).getBoundingClientRect().toJSON()),
      images:[...el("planPreviews").children].map(n=>n.getBoundingClientRect().top)};
  });
  assert.ok(plan.width<=width+1 && new Set(plan.images).size===1,JSON.stringify(plan));
  assert.ok(plan.buttons.every(b=>b.width>=44 && b.height>=44 && b.top===plan.buttons[0].top),JSON.stringify(plan));
  console.log("PASS paired viewport", width, height);
}

(async () => {
  const browser = await chromium.launch({channel:"msedge",headless:true,args:["--disable-gpu","--disable-background-networking"]});
  try {
    const page = await browser.newPage({offline:true,isMobile:true,hasTouch:true,serviceWorkers:"block"});
    for (const size of [[375,812,44,34,0],[320,568,0,0,0],[390,844,59,34,0],[844,390,0,21,47]]) await test(page,...size);
  } finally { await browser.close(); }
})().catch(error=>{console.error(error);process.exitCode=1});
