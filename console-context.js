// Shared by desktop documents, including the embedded image library.
// A panel can handle contextmenu first or add commands via ConsoleContext.open.
(() => {
  "use strict";
  if (window.ConsoleContext) return;
  const t = (zh, en) => document.documentElement.lang.startsWith("zh") ? zh : en;
  const icons = {
    undo: "M9 5 3 11l6 6M4 11h10a6 6 0 0 1 6 6v2",
    redo: "m15 5 6 6-6 6m5-6H10a6 6 0 0 0-6 6v2",
    cut: "M8 8 20 20M8 16 20 4M9 6a3 3 0 1 1-6 0 3 3 0 0 1 6 0M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0",
    copy: "M11 8h8q2 0 2 2v9q0 2-2 2h-8q-2 0-2-2v-9q0-2 2-2ZM15 5V4q0-2-2-2H5Q3 2 3 4v9q0 2 2 2h1",
    paste: "M8 5H6Q4 5 4 7v12q0 2 2 2h12q2 0 2-2V7q0-2-2-2h-2M8 3h8v4H8zM8 12h8M8 16h6",
    select: "M7 3H3v4m0 10v4h4m10 0h4v-4m0-10V3h-4M7 7h10v10H7z",
    delete: "M3 6h18M9 6V3h6v3M5 6l1 14q0 1 2 1h8q2 0 2-1l1-14M10 10v7m4-7v7",
    up: "M12 20V4m-7 7 7-7 7 7",
    down: "M12 4v16m-7-7 7 7 7-7",
    play: "M6 4v16l14-8Z",
    apply: "m4 12 5 5L20 6",
    open: "M13 4h7v7m0-7L10 14M9 5H5a2 2 0 0 0-2 2v12q0 2 2 2h12q2 0 2-2v-4",
    link: "M10 14l4-4M9 8l3-3a5 5 0 0 1 7 7l-3 3m-1 1-3 3a5 5 0 0 1-7-7l3-3"
  };
  let current, toast, timer;
  const layer = target => target?.closest("dialog[open], :popover-open") || document.body;
  function message(target, text) {
    clearTimeout(timer);
    toast?.remove();
    toast = document.createElement("div");
    toast.className = "cc-menu-feedback";
    toast.setAttribute("role", "status");
    toast.textContent = text;
    layer(target).append(toast);
    timer = setTimeout(() => toast.remove(), 2600);
  }
  async function copy(text) {
    await navigator.clipboard.writeText(text);
  }
  function close(restore = false) {
    if (!current) return;
    const {menu, focus} = current;
    current = null;
    menu.remove();
    if (restore && focus?.isConnected) focus.focus({preventScroll:true});
  }
  // Use the browser's edit history and real input events. Direct value assignment
  // would bypass both native undo and the panels' draft/change listeners.
  function textCommands(target) {
    const input = target.closest("textarea,input");
    const editable = target.isContentEditable && target.closest("[contenteditable]");
    const field = input || editable;
    const selection = window.getSelection();
    const commands = [];
    const command = (id, label, shortcut, run) => commands.push({id, label, shortcut, run});
    const exec = (name, value) => {
      if (!document.execCommand(name, false, value)) throw new Error(name);
    };
    if (field && !field.matches(":disabled") && (!input || input.selectionStart != null || input.type === "email" || input.type === "number")) {
      const write = !input?.readOnly;
      const selected = input && input.selectionStart != null ? input.selectionStart !== input.selectionEnd :
        selection && !selection.isCollapsed && (input || field.contains(selection.anchorNode));
      const focus = () => field.focus({preventScroll:true});
      if (write && document.activeElement === field) {
        if (document.queryCommandEnabled("undo")) command("undo", t("撤销","Undo"), "Ctrl+Z", () => exec("undo"));
        if (document.queryCommandEnabled("redo")) command("redo", t("重做","Redo"), "Ctrl+Y", () => exec("redo"));
      }
      if (selected && input?.type !== "password") {
        if (write) command("cut", t("剪切","Cut"), "Ctrl+X", () => { focus(); exec("cut"); });
        command("copy", t("复制","Copy"), "Ctrl+C", () => { focus(); exec("copy"); });
      }
      if (write) command("paste", t("粘贴","Paste"), "Ctrl+V", async () => {
        focus();
        const text = await navigator.clipboard.readText();
        if (!text || document.activeElement !== field || !field.isConnected || field.readOnly || field.matches(":disabled"))
          throw new Error("paste");
        exec("insertText", text);
      });
      command("select", t("全选","Select all"), "Ctrl+A", () => { focus(); input ? input.select() : exec("selectAll"); });
    } else if (selection && !selection.isCollapsed && selection.containsNode(target, true)) {
      const text = selection.toString();
      if (text) command("copy", t("复制","Copy"), "Ctrl+C", () => copy(text));
    }
    return commands;
  }
  function genericActions(target) {
    const link = target.closest("a[href]");
    if (link && /^https?:$/.test(link.protocol)) {
      const url = link.href;
      return [
        {id:"open", label:t("在新标签页打开","Open in new tab"), run:() => window.open(url, "_blank", "noopener,noreferrer")},
        {id:"link", label:t("复制链接","Copy link"), run:() => copy(url)}
      ];
    }
    const image = target.closest("img");
    if (image?.naturalWidth && image.naturalHeight && image.naturalWidth * image.naturalHeight <= 24000000) {
      return [{id:"copyImage", icon:"copy", label:t("复制图片","Copy image"), run:() => {
        const canvas = document.createElement("canvas");
        canvas.width = image.naturalWidth;
        canvas.height = image.naturalHeight;
        canvas.getContext("2d").drawImage(image, 0, 0);
        const png = new Promise((resolve,reject) => canvas.toBlob(blob => blob ? resolve(blob) : reject(), "image/png"));
        return navigator.clipboard.write([new ClipboardItem({"image/png":png})]);
      }}];
    }
    return [];
  }
  function open(event, actions, name) {
    event.preventDefault();
    close();
    const target = event.target;
    if (!(target instanceof Element) || !target.isConnected || target.closest(".cc-context-menu")) return;
    const edits = textCommands(target);
    const extra = actions || genericActions(target);
    if (!edits.length && !extra.length) return;
    const menu = document.createElement("div");
    menu.className = "cc-context-menu";
    menu.setAttribute("role","menu");
    menu.setAttribute("aria-label", name || t("操作","Actions"));
    menu.setAttribute("popover","manual");
    const focus = document.activeElement;
    current = {menu, focus, target};
    if (name) {
      const heading = document.createElement("div");
      heading.className = "cc-menu-label";
      heading.textContent = name;
      menu.append(heading);
    }
    const enabled = [];
    for (const group of [edits, extra]) {
      for (const item of group) {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.tabIndex = -1;
        btn.setAttribute("role","menuitem");
        btn.disabled = !!item.disabled;
        btn.dataset.action = item.id;
        if (item.danger) btn.classList.add("cc-menu-danger");
        if (menu.querySelector("button") && (item.danger || (group === extra && item === extra[0]))) {
          menu.append(document.createElement("hr"));
        }
        const path = icons[item.icon || item.id];
        if (path) btn.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="' + path + '"/></svg>';
        btn.append(item.label);
        if (item.shortcut) {
          const key = document.createElement("kbd");
          key.textContent = item.shortcut;
          btn.append(key);
        }
        btn.onclick = async () => {
          if (current?.menu !== menu) return;
          close(true);
          if (!target.isConnected || target.closest("[hidden], [inert], fieldset:disabled")) return;
          try {
            await item.run();
            if (["link","copyName","copyEntry","copyImage"].includes(item.id)) message(target, t("已复制","Copied"));
          } catch {
            message(target, item.id === "paste" ? t("请按 Ctrl+V 粘贴","Press Ctrl+V to paste") :
              t("操作未完成，请重试或使用键盘快捷键","Action unavailable. Retry or use the keyboard shortcut."));
          }
        };
        if (!btn.disabled) enabled.push(btn);
        menu.append(btn);
      }
    }
    // Preserve the caret, direction of selection and native edit history.
    menu.onmousedown = e => e.preventDefault();
    layer(target).append(menu);
    menu.showPopover();
    const rect = target.getBoundingClientRect();
    const keyboard = event.type === "keydown" || (!event.clientX && !event.clientY);
    const x = keyboard ? rect.left + 12 : event.clientX;
    const y = keyboard ? rect.top + Math.min(36, rect.height) : event.clientY;
    menu.style.left = Math.max(6, Math.min(x, innerWidth - menu.offsetWidth - 6)) + "px";
    menu.style.top = Math.max(6, Math.min(y, innerHeight - menu.offsetHeight - 6)) + "px";
    if (keyboard) enabled[0]?.focus({preventScroll:true});
    menu.onkeydown = e => {
      const i = enabled.indexOf(document.activeElement), n = enabled.length;
      const next = {ArrowDown:(i+1)%n, ArrowUp:(i+n-1)%n, Home:0, End:n-1}[e.key];
      if (next != null) {
        e.preventDefault();
        enabled[next]?.focus({preventScroll:true});
      }
      e.stopPropagation();
    };
  }
  window.ConsoleContext = {open, copy};
  window.addEventListener("contextmenu", event => {
    if (!event.defaultPrevented) open(event);
  });
  document.addEventListener("pointerdown", e => {
    if (current && !current.menu.contains(e.target)) close();
  }, true);
  window.addEventListener("keydown", event => {
    if (!current) return;
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    } else if (event.key === "Tab") {
      close(true);
    } else if (!current.menu.contains(event.target)) {
      if (["ArrowDown","ArrowUp","Home","End"].includes(event.key)) {
        event.preventDefault();
        event.stopPropagation();
        const buttons = current.menu.querySelectorAll("button:enabled");
        buttons[event.key === "ArrowUp" || event.key === "End" ? buttons.length-1 : 0]?.focus({preventScroll:true});
      } else close();
    }
  }, true);
  document.addEventListener("scroll", e => {
    if (current && !current.menu.contains(e.target)) close();
  }, true);
  for (const type of ["resize","blur","pagehide"]) window.addEventListener(type, () => close());
})();
