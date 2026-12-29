// Desktop and paired phones review the same library. Decisions never change game files.
(() => {
  "use strict";
  const root = document.getElementById("modelReview");
  if (!root || root.childElementCount) return;
  const phone = root.hasAttribute("data-phone");
  const module = phone ? root : root.closest("[data-module-panel]");
  const api = phone ? "/api/phone/model-review" : "/api/randomrealm/model-review";
  const cn = () => document.documentElement.lang.startsWith("zh");
  const t = (zh, en) => cn() ? zh : en;
  const text = {
    heading:["图片与模型评审","Image & model review"], pending:["待评审","Pending"], ready:["准备采用","Shortlist"],
    applied:["已采用","Applied"], rejected:["已淘汰","Rejected"], demo:["示例","Examples"],
    import:["导入作品","Import files"], refresh:["刷新候选库","Refresh library"],
    export:["导出采用清单","Export shortlist"], download:["下载原文件","Download original"],
    drop:["拖入图片或模型文件","Drop images or models here"],
    empty:["这里还没有作品","No items here yet"], none:["没有匹配的作品","No matching items"],
    examples:["查看示例","View examples"], search:["搜索作品或分组","Search items or groups"],
    previous:["上一件","Previous item"], next:["下一件","Next item"],
    photo:["图片","Image"], zoomIn:["放大图片","Zoom in"], zoomOut:["缩小图片","Zoom out"],
    imageHint:["点按放大，拖动查看细节","Tap to zoom, drag to pan"],
    finishVoice:["请先保存或取消语音留言。","Save or discard your voice note first."],
    phoneDemo:["示例仅供预览。在电脑上加入候选后即可评分。","Preview only. Add this example on desktop to rate it."],
    original:["材质","Material"], clay:["白模","Clay"], wire:["线框","Wireframe"],
    compare:["对比","Compare"], compareWith:["对比作品","Compare with"], local:["选择本机参照文件…","Choose local reference…"],
    swap:["交换位置，评审右侧作品","Swap sides and review the item on the right"],
    reset:["复位视角","Reset view"], spin:["自动旋转","Auto-rotate"], light:["切换冷暖光","Switch lighting"],
    bg:["切换背景","Change background"], expand:["放大查看","Expand viewer"], close:["退出放大","Exit expanded view"],
    play:["播放动画","Play animation"], pause:["暂停动画","Pause animation"], clip:["动画片段","Animation clip"],
    seek:["动画进度","Animation position"], open:["开盖","Open lid"], view:["拖动旋转，滚轮缩放，右键平移","Drag to rotate, scroll to zoom, right-drag to pan"],
    score:["评分","Rating"], add:["加入候选","Add to library"], mark:["准备采用","Shortlist"],
    unmark:["移回待评审","Back to pending"], reject:["淘汰","Reject"], undo:["撤销","Undo"],
    restore:["恢复候选","Restore"], info:["作品信息","File details"], name:["名称","Name"], group:["分组 / 用途","Group / intended use"],
    source:["来源","Source"], license:["许可","License"], missing:["未填写","Not provided"],
    notes:["评审备注","Review notes"], noteHint:["写下喜欢的地方，或需要调整的细节…","What works? What should change?"],
    added:["已加入候选库","Added to library"], already:["已在库中，保留原评审","Already in library · review kept"],
    saved:["已保存","Saved"], saving:["正在保存…","Saving…"], loading:["正在加载…","Loading…"],
    retry:["重试","Retry"], reload:["重新载入","Reload"], sort:["高分优先","Highest rated first"],
    shortHint:["只加入准备采用清单，不修改游戏","Shortlist only. No changes to the game."],
    demoHint:["内置示例，可加入候选库试评","Built-in example · add it to try a review"],
    missingMaps:["贴图未内嵌，部分材质可能缺失","Some textures are not embedded and may be missing"],
    invalid_transition:["评审状态有变化，请刷新后再操作","The review status changed. Refresh the library first."],
    library_unavailable:["暂时无法读写本机候选库，请检查磁盘空间后重试","Library unavailable. Check free disk space and retry."],
    revision_conflict:["此作品已在另一窗口或设备修改。本页内容仍在，请先复制需要保留的内容，再重新载入。","Changed in another window or on another device. Copy any edits you want to keep before reloading."],
    local_only:["请在电脑上执行此操作","Use the desktop app for this action"],
    unavailable:["未能连接电脑上的候选库，请重试","Could not reach the library on your PC. Try again."],
    failed:["未能保存，编辑内容已保留","Could not save. Your edits are still here."],
    unsupported_format:["请用 PNG、JPEG、WebP 或支持的 3D 模型文件","Use PNG, JPEG, WebP or a supported 3D model"],
    type_mismatch:["请用图片对比图片，模型对比模型","Compare two images or two models"],
    invalid_image:["图片无法显示，请检查文件格式和尺寸","Cannot display image. Check the format and dimensions."],
    image_limit:["图片上限 24 MiB、单边 8192 像素、总计 2400 万像素","Limit: 24 MiB, 8192 pixels per side, 24 megapixels"],
    external_resource:["模型引用了外部文件，请将贴图和几何数据打包为 GLB","This model uses external files. Export a GLB with embedded textures and geometry."],
    unsupported_compression:["请导出未使用 Draco 或 KTX2 压缩的 GLB","Export a GLB without Draco or KTX2 compression"],
    too_large:["单个文件不能超过 64 MiB","Each file must be at most 64 MiB"],
    too_complex:["模型过于复杂，请先简化网格","Model too complex. Simplify its mesh first."],
    invalid_model:["无法读取模型，请检查格式与网格","Could not read this model. Check its format and geometry."],
    file_missing:["原文件缺失，请重新导入同一文件","File missing. Reimport the same file."],
    missing_name:["请填写名称","Enter a name"], no_webgl:["3D 预览需要 WebGL 2，请检查浏览器图形加速","3D preview needs WebGL 2. Check browser graphics acceleration."],
    integrity:["文件内容与评审记录不符，请重新导入原件","File differs from the reviewed copy. Reimport the original."],
    invalid_text:["请检查文字长度和特殊字符","Check the text length and special characters"]
  };
  const tr = key => t(...(text[key] || text.unavailable));
  const paths = {
    photo:'M4 3h16q1 0 1 1v16q0 1-1 1H4q-1 0-1-1V4q0-1 1-1ZM3 18l6-6 4 4 3-4 5 6M16 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
    previous:'m15 6-6 6 6 6',next:'m9 6 6 6-6 6',zoomIn:'M5 12h14M12 5v14',zoomOut:'M5 12h14',
    cube:'M12 2 21 7v10l-9 5-9-5V7z M3 7l9 5 9-5 M12 12v10 M7.5 4.5l9 5',
    import:'M12 16V3m-5 5 5-5 5 5M4 14v6h16v-6', export:'M12 3v13m-5-5 5 5 5-5M4 15v5h16v-5',
    refresh:'M20 11a8 8 0 1 0-1.5 6M20 4v7h-7',
    compare:'M10 4H3v16h7M14 4h7v16h-7M12 2v20', spin:'M8 15c-4-.6-6-2-6-4s4-4 10-4 10 2 10 4-3 4-10 4m3-3-3 3 3 3',
    swap:'M3 8h17l-4-4m5 12H4l4 4',
    light:'M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.4 1.4M17.6 17.6 19 19M5 19l1.4-1.4M17.6 6.4 19 5M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0',
    reset:'M3 9V4h5m8 0h5v5M3 15v5h5m8 0h5v-5M16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0',
    expand:'M3 9V3h6m6 0h6v6m0 6v6h-6M9 21H3v-6', close:'M3 9h6V3m6 0v6h6m0 6h-6v6M9 21v-6H3',
    play:'M6 4v16l13-8z',pause:'M8 4v16M16 4v16',cross:'M6 6l12 12M6 18 18 6',check:'M4 12l5 5L20 6',
    plus:'M12 5v14M5 12h14',sort:'M4 6h12M4 11h9M4 16h5m9-6v10m-3-3 3 3 3-3',
    star:'M12 2.5l3 6.1 6.8 1-4.9 4.8 1.15 6.7L12 18l-6.05 3.1 1.15-6.7-4.9-4.8 6.8-1Z'
  };
  const icon = key => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+paths[key]+'"/></svg>';
  const btn = (id, label = id, glyph = id, compact = false) => '<button type="button" data-id="'+id+'" data-tip="'+label+'">'+
    (glyph ? icon(glyph) : "")+(compact?"":'<span data-i="'+label+'"></span>')+'</button>';
  const tiny = id => btn(id,id,id,true);
  const modelFormats = ".glb,.gltf,.obj,.fbx,.stl";
  const imageFormats = ".png,.jpg,.jpeg,.webp";
  const formats = modelFormats + "," + imageFormats;
  const isImage = row => !!row && imageFormats.split(",").includes("."+row.format);
  const types = "PNG · JPEG · WebP ≤ 24 MiB / GLB · glTF · FBX · OBJ · STL ≤ 64 MiB";
  const fields = {name:120, group:100, source:1000, license:300};
  const node = (tag, name, value="") => { const e=document.createElement(tag);e.className=name;e.textContent=value;return e; };
  const tabs = ["pending","ready","rejected","applied","demo"];
  root.innerHTML = `
    <details class="mr-drawer">
      <summary>${icon("cube")}<strong data-i="heading"></strong><span class="mr-sub" data-id="overview"></span></summary>
      <div class="mr-content">
        <div class="mr-bar">
          <div class="mr-nav" data-id="tabs"></div>
          <div class="mr-tools">${tiny("refresh")}${btn("export")}${btn("import")}</div>
          <input hidden multiple data-id="picker" type="file" accept="${formats}">
          <input hidden data-id="reference" type="file" accept="${formats}">
        </div>
        <div class="mr-message" role="status" data-id="message" hidden>
          <span></span>${btn("undo","undo",null)}${btn("retry","retry",null)}${btn("reload","reload",null)}
        </div>
        <div class="mr-empty" data-id="empty" hidden>${icon("cube")}<strong></strong>
          <small>${types}</small>${btn("examples","examples",null)}
        </div>
        <div class="mr-body" data-id="body" hidden>
          <aside class="mr-side">
            <div class="mr-search"><input type="search" data-id="search" autocomplete="off">${tiny("sort")}</div>
            <div class="mr-list" data-id="list"></div>
            <small class="mr-types">${types}</small>
          </aside>
          <div class="mr-main">
            <div class="mr-stage" data-id="stage">
              <div class="mr-toolbar">
                <div class="mr-modes">${["original","clay","wire"].map(id=>btn(id,id,null)).join("")}</div>
                <div class="mr-zoom" data-id="zoom" hidden>${tiny("zoomOut")}<span data-id="zoomLevel">100%</span>${tiny("zoomIn")}</div>
                <div class="mr-controls">${btn("compare")}${tiny("light")}<button type="button" data-id="bg" data-tip="bg"><i></i></button>
                  ${tiny("spin")}${tiny("reset")}${tiny("expand")}</div>
              </div>
              <div class="mr-views" data-id="views">
                <canvas data-id="canvas" tabindex="0"></canvas>
                <div class="mr-photos" data-id="photos" hidden></div>
                <div class="mr-pair" data-id="pair" hidden>
                  <span></span><select data-id="other"></select>${tiny("swap")}
                </div>
                <div class="mr-loading" data-id="loading" role="status" hidden></div>
                <div class="mr-clip" data-id="motion" hidden>
                  ${tiny("play")}<select data-id="clip"></select><input type="range" data-id="seek" min="0" max="1000" value="0">
                </div>
              </div>
              <div data-id="warnings" class="mr-warning" hidden></div>
            </div>
            <div class="mr-decision" data-id="decision">
              <div class="mr-identity"><strong data-id="title"></strong><small data-id="stats"></small></div>
              <div class="mr-step" data-id="steps">${tiny("previous")}<small data-id="position"></small>${tiny("next")}</div>
              <div class="mr-stars" data-id="stars" role="group"></div>
              <div class="mr-actions">${btn("add","add","plus")}${btn("reject","reject","cross")}${btn("mark","mark","check")}</div>
            </div>
            <small class="mr-sub" data-id="caption"></small>
            <div class="mr-review" data-id="edit">
              <textarea data-id="notes" data-field="notes" maxlength="3000" rows="2"></textarea>
              <div data-id="voices"></div>
              <details class="mr-info">
                <summary><span data-i="info"></span><span data-id="saveState" role="status"></span></summary>
                <div class="mr-grid">
                  ${Object.entries(fields).map(([id,len])=>'<label><span data-i="'+id+'"></span><input data-field="'+id+'" type="text" autocomplete="off" maxlength="'+len+'"></label>').join("")}
                </div>
                <div class="mr-file"><span data-id="filename"></span>${btn("download","download","export")}</div>
              </details>
            </div>
          </div>
        </div>
        <div class="mr-drop" data-id="drop" hidden>${icon("import")}<span data-i="drop"></span><small>${types}</small></div>
      </div>
    </details>`;

  const el=Object.fromEntries([...root.querySelectorAll("[data-id]")].map(e=>[e.dataset.id,e]));
  const drawer=root.querySelector(".mr-drawer");
  if(phone) {
    drawer.open=true;
    for(const control of [el.import,el.export,el.download,el.reference,el.picker])control.hidden=true;
    el.edit.querySelector(".mr-info").hidden=true;
    el.notes.after(el.saveState);
  }
  const inputs=[...root.querySelectorAll("[data-field]")];
  const samples=[
    ["tide","潮汐旅箱","Tidekeeper"],["astral","星穹秘匣","Astral reliquary"],["foundry","熔炉机箱","Foundry case"]
  ].map(([key,zh,en])=>({id:"demo-"+key, file:key, zh, en, status:"demo", format:"glb"}));
  const titleOf=row=>row.status==="demo"?t(row.zh,row.en):row.name;
  const demo=row=>row?.status==="demo";
  const locate=id=>[...rows,...samples].find(row=>row.id===id);
  const number=n=>n.toLocaleString(cn()?"zh-CN":"en-US");
  const fileSize=n=>n>=1048576?(n/1048576).toFixed(1)+" MiB":Math.ceil(n/1024)+" KiB";
  const err=code=>Object.assign(new Error(code),{code});
  const messageOf=(e,fallback="unavailable")=>tr(Object.hasOwn(text,e?.code)?e.code:fallback);
  const thumbs=new Map();
  let rows=[], tab="", current=null, sorted=false, busy=false, loading=false, initialized=false;
  let edits={}, writing=null, saveTimer, saveError=null, undo=null, messageTimer;
  let studio, boot, first, second, sequence=0, loadController, reference=null, partner="";
  let playing=false, spinning=false, warm=false, mode="original", background=0;
  let previousId="", disposing=0, overviewCounts=null;
  let session=0, sessionAbort=new AbortController();
  const active=()=>drawer.open && !module.hidden;
  const dirty=()=>!!Object.keys(edits).length;
  const voiceBusy=()=>!!window.ReviewVoice?.busy();
  const hasDraft=()=>!!(dirty() || writing || busy || voiceBusy());
  window.ModelReview={hasDraft};
  if(phone)window.ReviewPanel={busy:hasDraft,clear:clearSession};

  function tip(button,key) {
    button.title=tr(key);
    button.setAttribute("aria-label",tr(key));
  }
  function button(button,key,glyph) {
    tip(button,key);
    if(glyph)button.querySelector("svg").outerHTML=icon(glyph);
    const span=button.querySelector("span");
    if(span)span.textContent=tr(key);
  }
  function press(element,value){element.setAttribute("aria-pressed",String(!!value));}
  function say(value="",bad=false,reverse=null,again=null) {
    clearTimeout(messageTimer);
    undo=reverse;
    el.message.querySelector("span").textContent=value;
    el.message.hidden=!value;
    el.message.classList.toggle("error",bad);
    el.undo.hidden=!reverse;
    el.retry.hidden=!again;
    el.retry.onclick=again;
    el.reload.hidden=!saveError;
    if(value && !bad)messageTimer=setTimeout(()=>say(),reverse?8000:3600);
  }
  async function send(path,body,signal) {
    const epoch=session;
    if(phone && !active() && !body)throw err("unavailable");
    const form=body instanceof FormData;
    const options={cache:"no-store", credentials:"same-origin", mode:"same-origin", redirect:"error",
      referrerPolicy:"same-origin",headers:phone?{"X-Codex-Phone":"1"}:{"X-Model-Review":"1"},signal:signal||sessionAbort.signal};
    if(body){
      options.method="POST";
      if(!form) options.headers["Content-Type"]="application/json";
      options.body=form?body:JSON.stringify(body);
    }
    const res=await fetch(api+path,options);
    if(!res.ok) {
      const result=await res.json().catch(()=>({}));
      if(phone && res.status===401 && session===epoch)window.dispatchEvent(new Event("review-auth-lost"));
      throw err(result.code||result.error||"unavailable");
    }
    const data=await (path.startsWith("/file/") ? res.arrayBuffer() : res.json());
    if(epoch!==session)throw err("unavailable");
    return data;
  }
  const maxBytes=64*1024*1024;
  function fileFormat(file) {
    const format=file.name.split(".").at(-1).toLowerCase();
    if(!formats.split(",").includes("."+format))throw err("unsupported_format");
    if(isImage({format})&&file.size>24*1024*1024)throw err("image_limit");
    if(file.size>maxBytes)throw err("too_large");
    return format;
  }
  async function read(row,signal) {
    if(row.local)return row.local.arrayBuffer();
    if(demo(row)){
      const response=await fetch("/model-review/demos/"+row.file+".glb?v=1",{
        signal,mode:"same-origin",headers:phone?{"X-Codex-Phone":"1"}:{}
      });
      if(!response.ok)throw err("file_missing");
      const bytes=await response.arrayBuffer();
      row.bytes=bytes.byteLength;
      return bytes;
    }
    const bytes=await send("/file/"+row.id,null,signal);
    if(bytes.byteLength!==row.bytes)throw err("integrity");
    // LAN HTTP has no Web Crypto on some phones. The authenticated phone
    // endpoint verifies the file digest before streaming it.
    if(phone && !globalThis.crypto?.subtle)return bytes;
    const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
    if([...digest].map(n=>n.toString(16).padStart(2,"0")).join("")!==row.id)throw err("integrity");
    return bytes;
  }
  function download(name,data) {
    const url=URL.createObjectURL(data),link=document.createElement("a");
    link.href=url;link.download=name;link.click();
    setTimeout(()=>URL.revokeObjectURL(url),30000);
  }
  function library() {return tab==="demo"?samples:rows.filter(row=>row.status===tab);}
  function visible() {
    const query=el.search.value.trim().toLowerCase();
    const result=library().filter(row=>[titleOf(row),row.group,row.filename,row.source,row.notes]
      .some(x=>x?.toLowerCase().includes(query)));
    if(sorted)result.sort((x,y)=>(y.rating||0)-(x.rating||0));
    return result;
  }
  const count=status=>rows.filter(row=>row.status===status).length;
  function overview() {
    const pending=overviewCounts?.pending??count("pending"), ready=overviewCounts?.ready??count("ready");
    el.overview.textContent=!(pending||ready)?t("图片与 3D 预览","Images & 3D previews")
      : [t(pending+" 个待评审",pending+" pending"),t(ready+" 个准备采用",ready+" shortlisted")].join(" · ");
  }
  function nav() {
    overview();
    for(const id of tabs){
      const b=el.tabs.querySelector('[data-tab="'+id+'"]');
      b.firstChild.textContent=tr(id);
      b.lastChild.textContent=id==="demo"||phone&&!count(id)?"":count(id);
      press(b,tab===id);
    }
    el.export.hidden=phone||tab!=="ready"||!count("ready");
    el.sort.hidden=tab==="demo";
    press(el.sort,sorted);
    const selected=el.tabs.querySelector('[aria-pressed="true"]');
    if(phone&&selected&&el.tabs.scrollWidth>el.tabs.clientWidth) {
      const outer=el.tabs.getBoundingClientRect(), inner=selected.getBoundingClientRect();
      if(inner.left<outer.left||inner.right>outer.right)el.tabs.scrollLeft+=inner.left-outer.left;
    }
  }
  function list() {
    const items=visible(), saved=el.list.scrollTop;
    const names=new Set(),duplicates=new Set();
    for(const row of items) {
      if(names.has(titleOf(row)))duplicates.add(titleOf(row));
      names.add(titleOf(row));
    }
    const nodes=items.map(row=>{
      const b=node("button","mr-card");
      b.type="button";b.dataset.key=row.id;
      b.setAttribute("aria-current",String(row.id===current?.id));
      const photo=node("span","mr-thumbnail");
      if(thumbs.has(row.id)) {
        const img=node("img","");img.alt="";img.src=thumbs.get(row.id);photo.append(img);
      } else photo.innerHTML=icon(isImage(row)?"photo":"cube");
      const label=node("span","mr-label");
      label.append(node("strong","",titleOf(row)));
      const sub=node("small","",row.group||row.format.toUpperCase()+(row.bytes?" · "+fileSize(row.bytes):""));
      if(duplicates.has(titleOf(row)))sub.prepend("#"+row.id.slice(0,6)+" · ");
      if(row.rating)sub.prepend(node("span","mr-rated","★ "+row.rating+"  "));
      label.append(sub);
      b.append(photo,label);
      b.onclick=()=>go(tab,row.id);
      return b;
    });
    if(!nodes.length)nodes.push(node("small","mr-nomatch",tr("none")));
    el.list.replaceChildren(...nodes);el.list.scrollTop=saved;
    const at=items.findIndex(row=>row.id===current?.id);
    el.steps.hidden=items.length<=1||at<0;
    el.position.textContent=(at+1)+" / "+items.length;
  }
  function step(offset) {
    const items=visible(), index=items.findIndex(row=>row.id===current?.id);
    if(index>=0&&items.length>1)go(tab,items[(index+offset+items.length)%items.length].id);
  }
  el.previous.onclick=()=>step(-1);
  el.next.onclick=()=>step(1);
  function updateStats() {
    if(!current)return;
    const parts=[current.format.toUpperCase()];
    if(current.bytes)parts.push(fileSize(current.bytes));
    if(isImage(current)&&el.photos.firstElementChild) {
      const img=el.photos.firstElementChild.firstChild;
      parts.push(img.naturalWidth+" × "+img.naturalHeight);
    }
    if(first) {
      parts.push(number(first.triangles)+t(" 个三角面"," triangles"));
      parts.push(number(first.materials)+t(" 种材质",first.materials===1?" material":" materials"));
    }
    el.stats.textContent=parts.join(" · ");
    el.warnings.textContent=first?.incomplete||second?.incomplete?tr("missingMaps"):"";
    el.warnings.hidden=!el.warnings.textContent;
  }
  function decisions() {
    if(!current)return;
    const example=demo(current);
    window.ReviewVoice?.show(el.voices,example?null:current,{api,phone,zh:cn()});
    el.title.textContent=(partner?"A  ·  ":"")+titleOf(current);el.title.title=el.title.textContent;
    el.edit.hidden=example;el.add.hidden=phone||!example;el.stars.hidden=example;
    el.reject.hidden=example||current.status==="applied";
    el.mark.hidden=(phone&&example)||current.status==="applied"||current.status==="rejected";
    button(el.mark,current.status==="ready"?"unmark":"mark","check");
    if(current.status!=="ready")el.mark.title=tr("shortHint");
    button(el.reject,current.status==="rejected"?"restore":"reject",current.status==="rejected"?"refresh":"cross");
    el.caption.textContent=example?tr(phone?"phoneDemo":"demoHint"):current.appliedRef||"";
    el.caption.hidden=!el.caption.textContent;
    for(const [i,b] of [...el.stars.children].entries()) {
      b.classList.toggle("filled",i<current.rating);press(b,i+1===current.rating);
      b.title=t((i+1)+" 星，重复点击可清除",(i+1)+" of 5 · select again to clear");
      b.setAttribute("aria-label",b.title);
    }
    if(!example)el.filename.textContent=current.filename+" · "+current.id.slice(0,12);
    updateStats();
  }
  function savedState() {
    el.saveState.textContent=saveError?tr("failed"):writing||dirty()?tr("saving"):"";
  }
  function lock(value) {
    busy=value;
    for(const control of root.querySelectorAll(".mr-bar button,.mr-decision button,.mr-info button,.mr-card,.mr-search :is(input,button)"))
      control.disabled=value;
    for(const field of inputs)field.readOnly=value;
    // A new recording must not start while an earlier navigation is awaiting a save.
    el.voices.inert=value;
    el.undo.disabled=value;el.swap.disabled=value;
    markAvailability();
  }
  function markAvailability(){
    const loaded=first||el.photos.childElementCount;
    el.mark.disabled=busy||(!loaded&&current?.status!=="ready");
    el.add.disabled=busy||!first;
  }
  function replace(row) {
    overviewCounts=null;
    const i=rows.findIndex(v=>v.id===row.id);
    if(i<0)rows.unshift(row);else rows[i]=row;
    if(current?.id===row.id)current=row;
  }
  async function patch(row,changes) {
    const data=await send("/review",{id:row.id,revision:row.revision,changes});
    const updated={...row,...data.model};
    replace(updated);
    return updated;
  }
  async function flush() {
    clearTimeout(saveTimer);
    if(writing)return writing;
    if(!dirty())return !saveError;
    const ticket=current, epoch=session;
    writing=(async()=>{
      try {
        while(dirty()&&current?.id===ticket.id) {
          const changes={...edits};
          await patch(current,changes);
          for(const [key,value] of Object.entries(changes))if(edits[key]===value) {
            delete edits[key];
            const input=inputs.find(f=>f.dataset.field===key);
            if(input&&input!==document.activeElement)input.value=current[key];
          }
        }
        if(epoch!==session)return false;
        if(saveError){saveError=null;say();}
        decisions();list();
        return true;
      } catch(e) {
        if(epoch!==session)return false;
        saveError=e;
        say(messageOf(e,"failed"),true,null,e.code==="revision_conflict"?null:()=>void flush());
        return false;
      } finally {if(epoch===session){writing=null;savedState();}}
    })();
    savedState();
    return writing;
  }
  for(const input of inputs) input.oninput=()=>{
    if(!current||demo(current))return;
    edits[input.dataset.field]=input.value;
    clearTimeout(saveTimer);savedState();
    saveTimer=setTimeout(()=>void flush(),600);
  };
  window.addEventListener("beforeunload",event=>{
    if(hasDraft()){event.preventDefault();event.returnValue="";}
  });
  async function act(fn,{skipFlush=false}={}) {
    if(busy)return;
    if(voiceBusy()){say(tr("finishVoice"));return;}
    const epoch=session;
    lock(true);
    try {
      if((!skipFlush&&!await flush())||epoch!==session)return;
      await fn();
    } catch(e) {
      if(epoch===session)say(messageOf(e),true,null,()=>refresh());
    } finally {if(epoch===session)lock(false);}
  }

  function message3D(value) {
    el.loading.textContent=value;
    el.loading.hidden=!value;
  }
  async function viewer() {
    clearTimeout(disposing);
    if(!studio) {
      boot ||= import("/model-review/viewer.js?v=1").catch(e=>{boot=null;throw e;});
      const {createStudio}=await boot;
      if(!studio) {
        studio=createStudio(el.canvas, f=>el.seek.value=Math.round(f*1000), code=>message3D(tr(code)));
        studio.setLight(warm);
        studio.setMode(mode);
      }
    }
    return studio;
  }
  function stopPlayback() {
    playing=false;spinning=false;
    studio?.play(false);studio?.spin(false);
    button(el.play,"play","play");press(el.spin,false);
  }
  function stopLoading() {
    sequence++;
    loadController?.abort();
    loadController=null;
  }
  function clearView() {
    stopLoading();
    stopPlayback();
    for(const img of el.photos.querySelectorAll("img"))URL.revokeObjectURL(img.src);
    el.photos.replaceChildren();
    setZoom(1);
    studio?.release(first);
    studio?.release(second);
    first=second=null;loading=false;
    studio?.show(null);
    el.motion.hidden=el.pair.hidden=true;
    el.views.classList.remove("split");
    el.seek.value=0;
    press(el.compare,false);
  }
  function sleepView() {
    if(document.fullscreenElement===el.stage)void document.exitFullscreen().catch(()=>{});
    window.ReviewVoice?.stop?.();
    for(const audio of root.querySelectorAll("audio"))audio.pause();
    clearView();
    if(dirty())void flush();
    clearTimeout(disposing);
    disposing=setTimeout(()=>{
      if(studio&&!active()&&!busy) {
        studio.dispose();studio=null;
        const next=el.canvas.cloneNode(false);
        el.canvas.replaceWith(next);el.canvas=next;
      }
    },1200);
  }
  function saveThumb(view,entry,row) {
    if(row.local||thumbs.has(row.id))return;
    rememberThumb(row,view.thumbnail(entry));
  }
  function rememberThumb(row,url) {
    if(thumbs.size>=120)thumbs.delete(thumbs.keys().next().value);
    thumbs.set(row.id,url);
    const item=el.list.querySelector('[data-key="'+row.id+'"] .mr-thumbnail');
    if(item) {
      const img=node("img","");img.alt="";img.src=thumbs.get(row.id);item.replaceChildren(img);
    }
  }
  function photoThumb(image,row) {
    if(row.local||thumbs.has(row.id))return;
    const ratio=Math.min(1,168/image.naturalWidth,144/image.naturalHeight);
    const surface=document.createElement("canvas");
    surface.width=Math.max(1,Math.round(image.naturalWidth*ratio));
    surface.height=Math.max(1,Math.round(image.naturalHeight*ratio));
    const ctx=surface.getContext("2d");
    if(!ctx)return;
    ctx.drawImage(image,0,0,surface.width,surface.height);
    rememberThumb(row,surface.toDataURL("image/png"));
  }
  async function decodePhoto(bytes,row) {
    const img=new Image();
    img.alt=titleOf(row);img.draggable=false;
    const mime=row.format==="jpg"?"jpeg":row.format;
    img.src=URL.createObjectURL(new Blob([bytes],{type:"image/"+mime}));
    try {
      await img.decode();
      if(!img.naturalWidth||!img.naturalHeight)throw err("invalid_image");
      return img;
    } catch {
      URL.revokeObjectURL(img.src);
      throw err("invalid_image");
    }
  }
  // Both sides share the same magnification and normalized pan on touch and desktop.
  let zoom=1, panX=0, panY=0, drag=null;
  function setZoom(value,x=0,y=0) {
    zoom=Math.max(1,Math.min(4,value));
    const edge=(zoom-1)/2;
    panX=Math.min(edge,Math.max(-edge,x));
    panY=Math.min(edge,Math.max(-edge,y));
    for(const img of el.photos.querySelectorAll("img"))
      img.style.transform="translate("+panX*100+"%,"+panY*100+"%) scale("+zoom+")";
    el.zoomLevel.textContent=Math.round(zoom*100)+"%";
    el.zoomOut.disabled=zoom<=1;el.zoomIn.disabled=zoom>=4;
    el.photos.classList.toggle("zoomed",zoom>1);
  }
  el.zoomIn.onclick=()=>setZoom(zoom+.5,panX,panY);
  el.zoomOut.onclick=()=>setZoom(zoom-.5,panX,panY);
  function showPhoto(img,row) {
    const pane=node("button","mr-photo");
    pane.type="button";pane.title=tr("imageHint");
    pane.setAttribute("aria-label",titleOf(row)+" · "+tr("imageHint"));
    pane.append(img);el.photos.append(pane);
    setZoom(zoom,panX,panY);
    pane.onpointerdown=e=>{
      if(!e.isPrimary||e.button!==0)return;
      drag={id:e.pointerId,left:e.clientX,top:e.clientY,x:panX,y:panY,moved:false};
      if(zoom>1)pane.setPointerCapture(e.pointerId);
    };
    pane.onpointermove=e=>{
      if(e.pointerId!==drag?.id || !e.buttons)return;
      const dx=e.clientX-drag.left,dy=e.clientY-drag.top;
      if(Math.hypot(dx,dy)<5&&!drag.moved)return;
      drag.moved=true;
      if(zoom>1)setZoom(zoom,drag.x+dx/pane.clientWidth,drag.y+dy/pane.clientHeight);
    };
    pane.onpointercancel=()=>{drag=null;};
    pane.onclick=e=>{
      if(!e.detail||!drag?.moved) {
        const rect=pane.getBoundingClientRect();
        if(zoom>1||!e.detail)setZoom(zoom===1?2:1);
        else setZoom(2,.5-(e.clientX-rect.left)/rect.width,.5-(e.clientY-rect.top)/rect.height);
      }
      drag=null;
    };
  }
  async function fillThumbs(view,ticket,signal) {
    // Avoid downloading a whole collection when opening a large review library.
    for(const row of visible().slice(0,phone?4:10)) {
      if(thumbs.has(row.id)||row.bytes>5*1024*1024)continue;
      if(!isImage(row)&&(!view||(phone&&!demo(row))))continue;
      await new Promise(resolve=>setTimeout(resolve,120));
      if(ticket!==sequence||busy||document.hidden||!active())break;
      let entry;
      try {
        const bytes=await read(row,signal);
        if(ticket!==sequence)break;
        if(isImage(row)){
          const img=await decodePhoto(bytes,row);
          try {if(ticket===sequence)photoThumb(img,row);}
          finally {URL.revokeObjectURL(img.src);}
        } else if(view) {
          entry=await view.load(bytes,row.format);
          if(ticket===sequence)saveThumb(view,entry,row);
        }
      } catch { /* A selected file receives its own full error message. */ }
      finally {if(entry)view.release(entry);}
    }
  }
  function clips() {
    const activeClip=first?.clips.length?first:second;
    el.motion.hidden=!activeClip?.clips.length;
    if(el.motion.hidden)return;
    el.clip.replaceChildren(...activeClip.clips.map((value,i)=>
      new Option(value.name==="Open"&&(demo(current)||current.source?.startsWith("Codex Console · "))?tr("open"):value.name||tr("clip")+" "+(i+1),String(i))));
    el.clip.value=String(activeClip.clip);
    el.clip.disabled=activeClip.clips.length<2;
  }
  function partners() {
    const priority=row=>(row.status==="rejected"?8:row.status==="applied"?4:0)
      +(current.group&&current.group===row.group?0:2)+(row.status==="pending"?0:1);
    const set=demo(current)?[...samples,...rows]:[...rows].sort((a,b)=>priority(a)-priority(b)).concat(samples);
    return set.filter(row=>row.id!==current.id && isImage(row)===isImage(current)
      && !(demo(row)&&current.source==="Codex Console · "+row.file+".glb")
      && !(demo(current)&&row.source==="Codex Console · "+current.file+".glb"));
  }
  function drawPair() {
    const compare=partner?reference||locate(partner):null;
    el.pair.hidden=!compare;el.views.classList.toggle("split",!!compare);press(el.compare,!!compare);
    el.swap.hidden=!!reference;
    decisions();
    if(!compare)return;
    el.pair.querySelector("span").textContent="A  ·  "+titleOf(current);
    const options=partners(),names=new Set(),duplicates=new Set();
    for(const row of [current,...options]) {
      if(names.has(titleOf(row)))duplicates.add(titleOf(row));
      names.add(titleOf(row));
    }
    el.other.replaceChildren(...options.map(row=>new Option("B  ·  "+titleOf(row)+
      (duplicates.has(titleOf(row))?"   #"+row.id.slice(0,6):""),row.id)));
    if(reference)el.other.add(new Option("B  ·  "+reference.name,"local"));
    if(!phone)el.other.add(new Option(tr("local"),"choose"));
    el.other.value=partner;
  }
  async function present() {
    clearView();
    if(!active()||!current)return;
    const row=current, ticket=sequence;
    const photo=isImage(row);
    el.canvas.hidden=photo;
    el.photos.hidden=el.zoom.hidden=!photo;
    el.stage.querySelector(".mr-modes").hidden=el.light.hidden=el.spin.hidden=photo;
    el.reference.accept=photo?imageFormats:modelFormats;
    el.compare.hidden=phone&&!partners().length;
    const signal=(loadController=new AbortController()).signal;
    drawPair();updateStats();message3D(tr("loading"));
    loading=true;el.compare.disabled=true;markAvailability();
    const other=reference||locate(partner);
    try {
      const view=photo?null:await viewer();
      if(ticket!==sequence)return;
      for(const target of [row,other]) {
        if(!target)continue;
        const bytes=await read(target,signal);
        if(ticket!==sequence)return;
        if(photo) {
          const img=await decodePhoto(bytes,target);
          if(ticket!==sequence){URL.revokeObjectURL(img.src);return;}
          showPhoto(img,target);
          photoThumb(img,target);
          continue;
        }
        const entry=await view.load(bytes,target.format);
        if(ticket!==sequence){view.release(entry);return;}
        if(target===row)first=entry;else second=entry;
        saveThumb(view,entry,target);
      }
      view?.show(first,second);clips();updateStats();message3D("");
      void fillThumbs(view,ticket,signal);
    } catch(e) {
      if(ticket!==sequence)return;
      if((first||el.photos.childElementCount)&&other) {
        studio?.release(second);second=reference=null;partner="";
        studio?.show(first);drawPair();clips();updateStats();message3D("");
        say(titleOf(other)+" · "+messageOf(e,photo?"invalid_image":"invalid_model"),true);
      } else {
        message3D(messageOf(e,photo?"invalid_image":"invalid_model"));
      }
    } finally {
      if(ticket===sequence){loading=false;el.compare.disabled=false;markAvailability();}
    }
  }
  function display(id,resetComparison=true) {
    const items=visible();
    const next=items.find(row=>row.id===id)||items[0]||library()[0]||null;
    if(resetComparison || partner===next?.id || isImage(next)!==isImage(current) || (partner&& !reference && !locate(partner))) {
      partner="";reference=null;
    }
    current=next;
    previousId=id||next?.id||"";
    nav();list();
    el.empty.hidden=!!next;el.body.hidden=!next;
    el.empty.querySelector("strong").textContent=!phone&&tab==="pending"?tr("drop"):tr("empty");
    if(!next) {clearView();window.ReviewVoice?.show(el.voices,null,{api,phone,zh:cn()});return;}
    for(const f of inputs)f.value=next[f.dataset.field]||"";
    el.edit.querySelector(".mr-info").open=false;
    decisions();savedState();
    const selected=el.list.querySelector('[aria-current="true"]');
    if(selected){
      if(selected.offsetTop<el.list.scrollTop || selected.offsetTop+selected.offsetHeight>el.list.scrollTop+el.list.clientHeight)
        el.list.scrollTop=Math.max(0,selected.offsetTop-10);
      if(el.list.scrollWidth>el.list.clientWidth)el.list.scrollLeft=Math.max(0,selected.offsetLeft-5);
    }
    void present();
  }
  function go(next,id) {
    if(next===tab&&id===current?.id&&!loading&&(first||el.photos.childElementCount))return;
    return act(()=>{
      const changed=tab!==next;
      if(changed)el.search.value="";
      tab=next;
      display(id,changed);
    });
  }
  async function refresh(force=false) {
    if(busy)return;
    if(voiceBusy()){say(tr("finishVoice"));return;}
    const discard=force&&(dirty()||!!saveError);
    if(discard) {
      if(!confirm(t("放弃未保存的编辑并读取最新评审？","Discard unsaved edits and reload the latest review?")))return;
      clearTimeout(saveTimer);
    }
    await act(async()=>{
      const data=await send("");
      // If the reload failed, keep both the draft and its retry affordance.
      if(discard) {edits={};saveError=null;say();}
      const wasEmpty=!rows.length;
      rows=data.models;overviewCounts=null;
      if(!initialized) {
        tab=rows.length ? ["pending","ready","applied","rejected"].find(k=>count(k)):"demo";
        initialized=true;
      }
      if(tab==="demo" && wasEmpty && count("pending"))tab="pending";
      nav();
      if(active()) {
        if(el.message.classList.contains("error"))say();
        const id=current?.id||previousId;
        if(id&&locate(id)&&current&&!demo(current)&&locate(id).status!==tab)tab=locate(id).status;
        display(id,false);
      }
    },{skipFlush:discard});
  }
  // Reconcile metadata when returning from another app, and while watching the
  // library. Never replace the editor, restart the preview, or download unchanged files.
  let checking=false, watchTimer;
  function idle() {
    return active()&&!document.hidden&&initialized&&!loading&&!hasDraft()&&!saveError&&!undo
      &&!el.edit.contains(document.activeElement)&&!el.search.matches(":focus")
      &&!el.message.classList.contains("error");
  }
  async function checkLibrary() {
    if(checking||!idle())return;
    checking=true;
    const ticket=sequence, selected=current;
    try {
      const {models}=await send("");
      if(ticket!==sequence||selected!==current||!idle())return;
      if(models.length===rows.length&&models.every((row,i)=>row.id===rows[i].id&&
        row.revision===rows[i].revision&&row.voices?.length===rows[i].voices?.length))return;
      const wasEmpty=!rows.length;
      rows=models;overviewCounts=null;
      if(wasEmpty&&demo(current)&&count("pending")&&!partner&&!playing&&!spinning) {
        tab="pending";el.search.value="";display();return;
      }
      const updated=current&&locate(current.id);
      if(!updated) {display();return;}
      current=updated;
      tab=current.status;
      for(const input of inputs)input.value=current[input.dataset.field]||"";
      if(partner&&!reference&&!locate(partner)) {display(current.id);return;}
      nav();list();drawPair();
      el.compare.hidden=phone&&!partners().length;
    } catch { /* Keep the last good view. Explicit refresh reports connection errors. */ }
    finally {checking=false;}
  }
  function watchLibrary() {
    clearInterval(watchTimer);
    if(!active()||document.hidden)return;
    void checkLibrary();
    watchTimer=setInterval(checkLibrary,30000);
  }
  document.addEventListener("visibilitychange",watchLibrary);
  window.addEventListener("online",checkLibrary);
  window.addEventListener("focus",checkLibrary);
  async function decide(row,status) {
    const origin=row.status, items=visible(), index=items.findIndex(m=>m.id===row.id);
    const updated=await patch(row,{status});
    const next=items[index+1]||items[index-1];
    if(!next && status!=="rejected"){tab=status;el.search.value="";}
    display(next?.id||updated.id);
    say(titleOf(updated)+" · "+tr(status),false,()=>act(async()=>{
      const latest=locate(updated.id);
      if(latest?.status!==status)throw err("revision_conflict");
      await patch(latest,{status:origin});
      tab=origin;el.search.value="";display(updated.id);say();
    }));
  }
  async function add(bytes,filename,metadata) {
    const data=new FormData();
    data.append("file",new Blob([bytes],{type:"application/octet-stream"}),filename);
    for(const [key,value] of Object.entries(metadata))data.append(key,value);
    const result=await send("/import",data);
    replace(result.model);return result;
  }
  function addExample(shortlist) {
    if(phone)return;
    return act(async()=>{
      const row=current;
      const result=await add(await read(row),row.file+".glb",{
        name:titleOf(row), group:t("宝箱","Chests"),source:"Codex Console · "+row.file+".glb",
        license:t("本项目原创示例","Original project example")});
      if(thumbs.has(row.id))thumbs.set(result.model.id,thumbs.get(row.id));
      let item=result.model;
      if(shortlist && item.status==="pending")item=await patch(item,{status:"ready"});
      tab=item.status;el.search.value="";display(item.id);
      say(tr(result.duplicate?"already":"added")+" · "+titleOf(item));
    });
  }
  function ingest(files) {
    if(phone||!files.length||busy)return;
    return act(async()=>{
      const errors=[], imported=[];
      let duplicates=0;
      if(!initialized){rows=(await send("")).models;initialized=true;tab=rows.length?"pending":"demo";}
      for(const [i,file] of files.entries()){
        let view,entry;
        try {
          const format=fileFormat(file);
          say(t("正在导入 ","Importing ")+(i+1)+" / "+files.length+" · "+file.name);
          const bytes=await file.arrayBuffer();
          if(!isImage({format})) {
            view=await viewer();
            entry=await view.load(bytes,format);
          }
          const result=await add(bytes,file.name,{});
          if(result.duplicate)duplicates++;
          imported.push(result.model);
          if(entry)saveThumb(view,entry,result.model);
        } catch(e) {
          errors.push(file.name+" · "+messageOf(e,"invalid_model"));
        } finally {if(entry)view.release(entry);}
      }
      if(imported.length) {
        const item=imported.find(r=>r.status==="pending")||imported[0];
        tab=item.status;el.search.value="";display(item.id);
      }
      const info=[imported.length>duplicates?tr("added")+" × "+(imported.length-duplicates):"",
        duplicates?tr("already")+" × "+duplicates:"", ...errors.slice(0,3)].filter(Boolean);
      if(errors.length>3)info.push(t("另有 "+(errors.length-3)+" 个未导入",(errors.length-3)+" more files failed"));
      say(info.join("\n"),!!errors.length);
    });
  }


  for(const id of tabs) {
    const b=node("button","");
    b.type="button";b.dataset.tab=id;
    b.append(node("span",""),node("small",""));
    b.onclick=()=>go(id);
    el.tabs.append(b);
  }
  for(let value=1;value<=5;value++) {
    const b=node("button","");
    b.innerHTML=icon("star");b.type="button";
    b.onclick=()=>act(async()=>{
      await patch(current,{rating:current.rating===value?0:value});
      decisions();list();
    });
    el.stars.append(b);
  }
  el.mark.onclick=()=>demo(current)?addExample(true):act(()=>decide(current,current.status==="ready"?"pending":"ready"));
  el.add.onclick=()=>addExample(false);
  el.reject.onclick=()=>act(()=>decide(current,current.status==="rejected"?"pending":"rejected"));
  el.undo.onclick=()=>undo?.();
  el.reload.onclick=()=>refresh(true);
  el.refresh.onclick=()=>refresh();
  el.examples.onclick=()=>go("demo");
  if(!phone)el.import.onclick=()=>el.picker.click();
  el.picker.onchange=()=>{
    const files=Array.from(el.picker.files);
    el.picker.value="";void ingest(files);
  };
  function onDrag(e) {
    if(!e.dataTransfer.types.includes("Files"))return;
    e.preventDefault();e.stopPropagation();
    const dropping=e.type==="drop";
    el.drop.hidden=busy || dropping;
    if(dropping) {
      drawer.open=true;
      void ingest([...e.dataTransfer.files]);
    } else e.dataTransfer.dropEffect=busy?"none":"copy";
  }
  if(!phone)root.ondragenter=root.ondragover=root.ondrop=onDrag;
  root.ondragleave=e=>{if(!root.contains(e.relatedTarget))el.drop.hidden=true;};
  el.sort.onclick=()=>{sorted=!sorted;nav();list();};
  el.search.oninput=()=>list();
  el.search.onkeydown=e=>{
    if(e.key==="Enter"&&!e.isComposing&&visible().length)go(tab,visible()[0].id);
  };
  if(!phone)el.download.onclick=()=>act(async()=>{
    download(current.filename,new Blob([await read(current)],{type:"application/octet-stream"}));
  });
  if(!phone)el.export.onclick=()=>act(async()=>{
    const data=await send("");
    const shortlist=data.models.filter(row=>row.status==="ready");
    if(!shortlist.length){rows=data.models;display();say(tr("empty"));return;}
    const body={version:1, exported:new Date().toISOString(),models:shortlist};
    download("RandomRealm-shortlist.json",new Blob([JSON.stringify(body,null,2)],{type:"application/json"}));
  });

  function setMode(value) {
    mode=value;studio?.setMode(mode);
    for(const name of ["original","clay","wire"])press(el[name],mode===name);
  }
  for(const name of ["original","clay","wire"])el[name].onclick=()=>setMode(name);
  el.light.onclick=()=>{warm=!warm;press(el.light,warm);studio?.setLight(warm);};
  el.bg.onclick=()=>{
    background=(background+1)%3;
    el.views.dataset.background=String(background);press(el.bg,!!background);
  };
  el.spin.onclick=()=>{spinning=!spinning;press(el.spin,spinning);studio?.spin(spinning);};
  el.reset.onclick=()=>isImage(current)?setZoom(1):studio?.reset();
  el.views.ondblclick=e=>{if(e.target===el.canvas)studio?.reset();};
  el.views.onkeydown=e=>{if(e.target===el.canvas&&e.key==="Home")studio?.reset();};
  function expanded() {
    const large=document.fullscreenElement===el.stage||el.stage.classList.contains("large");
    button(el.expand,large?"close":"expand",large?"close":"expand");
    press(el.expand,large);
  }
  el.expand.onclick=async()=>{
    if(document.fullscreenElement===el.stage)await document.exitFullscreen();
    else if(el.stage.classList.contains("large"))el.stage.classList.remove("large");
    else {
      try {await el.stage.requestFullscreen();}
      catch {el.stage.classList.add("large");}
    }
    expanded();
  };
  document.addEventListener("fullscreenchange",expanded);
  document.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&el.stage.classList.contains("large")){
      el.stage.classList.remove("large");expanded();
    }
  });
  el.compare.onclick=()=>{
    if(!phone&&!partner&&!partners().length){el.reference.click();return;}
    partner=partner?"":partners()[0]?.id||"";
    reference=null;
    void present();
  };
  el.swap.onclick=()=>act(()=>{
    const next=locate(partner);
    if(!next||!current||reference)return;
    partner=current.id;tab=next.status;el.search.value="";display(next.id,false);
  });
  el.other.onchange=()=>{
    if(!phone&&el.other.value==="choose") {
      el.other.value=partner;el.reference.click();return;
    }
    if(el.other.value!=="local")reference=null;
    partner=el.other.value;
    void present();
  };
  if(!phone)el.reference.onchange=()=>{
    const file=el.reference.files[0];el.reference.value="";
    if(!file)return;
    try {
      const format=fileFormat(file);
      if(isImage({format})!==isImage(current))throw err("type_mismatch");
      reference={id:"local",local:file,name:file.name,format,bytes:file.size};
      partner="local";
      void present();
    } catch(e){say(messageOf(e),true);}
  };
  el.play.onclick=()=>{
    playing=!playing;studio?.play(playing);
    button(el.play,playing?"pause":"play",playing?"pause":"play");
  };
  el.clip.onchange=()=>{studio?.clip(Number(el.clip.value));el.seek.value=0;};
  el.seek.oninput=()=>studio?.seek(Number(el.seek.value)/1000);

  function translate() {
    if(!busy&&!undo&&!el.message.classList.contains("error"))say();
    for(const label of root.querySelectorAll("[data-i]"))label.textContent=tr(label.dataset.i);
    for(const b of root.querySelectorAll("[data-tip]"))tip(b,b.dataset.tip);
    for(const key of ["clip","seek","search","notes"])el[key].setAttribute("aria-label",tr(key));
    el.search.placeholder=tr("search");el.notes.placeholder=tr("noteHint");
    el.stars.setAttribute("aria-label",tr("score"));
    el.canvas.setAttribute("aria-label",tr("view"));
    el.other.setAttribute("aria-label",tr("compareWith"));
    el.empty.querySelector("strong").textContent=!phone&&tab==="pending"?tr("drop"):tr("empty");
    button(el.play,playing?"pause":"play",playing?"pause":"play");
    if(!voiceBusy())window.ReviewVoice?.clear?.();
    expanded();nav();list();decisions();clips();savedState();
    if(current&&active())drawPair();
  }
  setMode("original");translate();
  new MutationObserver(translate).observe(document.documentElement,{attributes:true,attributeFilter:["lang"]});
  let shown=false;
  function clearSession() {
    session++;
    sessionAbort.abort();
    sessionAbort=new AbortController();
    clearTimeout(saveTimer);
    clearInterval(watchTimer);
    edits={};writing=null;saveError=null;
    shown=initialized=sorted=false;
    current=reference=overviewCounts=null;
    previousId=tab=partner="";
    rows=[];thumbs.clear();
    sleepView();
    window.ReviewVoice?.clear?.();
    el.voices.replaceChildren();
    el.stage.classList.remove("large");
    el.list.replaceChildren();el.other.replaceChildren();el.clip.replaceChildren();
    el.pair.querySelector("span").textContent="";
    el.title.textContent=el.title.title=el.stats.textContent=el.filename.textContent=el.caption.textContent="";
    el.body.hidden=el.empty.hidden=true;
    el.search.value="";
    for(const input of inputs)input.value="";
    lock(false);message3D("");say();nav();savedState();
  }
  function syncPanel() {
    if(!phone&&!module.hidden&&!drawer.open&&!busy) {
      // The closed header only needs totals. Loading geometry is strictly opt-in.
      void send("/counts").then(counts=>{
        if(!drawer.open&&!busy){overviewCounts=counts;overview();}
      }).catch(()=>{});
    }
    if(active()===shown)return;
    shown=active();
    if(shown) {
      if(current&&(hasDraft()||saveError))void present();
      else void refresh();
      watchLibrary();
    }
    else {
      clearInterval(watchTimer);
      el.stage.classList.remove("large");
      el.drop.hidden=true;
      sleepView();
    }
  }
  drawer.addEventListener("toggle",syncPanel);
  new MutationObserver(syncPanel).observe(module,{attributes:true,attributeFilter:["hidden"]});
  if(!phone)root.hidden=false;
  if(!phone&&(new URLSearchParams(location.search).get("panel")==="models"||location.hash==="#model-review")) {
    drawer.open=true;
    requestAnimationFrame(()=>{if(active())root.scrollIntoView({block:"start"});});
  }
  syncPanel();
})();
