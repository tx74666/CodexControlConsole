(() => {
  "use strict";
  const words = {
    zh: {
      title: "协作动态", all: "全部项目", refresh: "刷新", loading: "正在读取本机进展…", empty: "过去 24 小时没有符合条件的已命名对话。",
      draft: "转为交接草稿", subject: "交接", ready: "本地交接草稿，尚未发送。可补充下一步并选择目标对话。",
      blocked: "暂时无法切换任务。请检查录音、其他窗口的草稿或待确认的发布。",
      failed: "本机进展暂时不可用，请稍后刷新。", partial: "仅显示部分记录", active: "进行中", idle: "本轮结束", recent: "近期动态",
      unknown: "待核实", wait: "等交接", handoff: "已交还", hold: "待决定", test: "可试玩", none: "暂无本轮可显示的进展",
      filter: "筛选", search: "搜索对话或进展", any: "全部", marked: "交接与验收", help: "本机 · 近 24 小时 · 仅已命名对话。点击行展开。交接与试玩以对话明确标记为准，不代表接管权限。",
      detail: "所在项目", time: "记录时间", old: "昨日", count: "条", update: "快照", retry: "当前保留上次快照"
    },
    en: {
      title: "Team activity", all: "All projects", refresh: "Refresh", loading: "Reading local updates…", empty: "No matching named chats in the last 24 hours.",
      draft: "Draft handoff", subject: "Handoff", ready: "Local draft only. Add next steps and choose a chat before sending.",
      blocked: "Cannot switch tasks yet. Check recording, drafts in other windows or pending reviews.",
      failed: "Local updates unavailable. Try refreshing.", partial: "Partial list", active: "Working", idle: "Turn ended", recent: "Recent",
      unknown: "Unverified", wait: "Waiting", handoff: "Released", hold: "Decision", test: "Playable", none: "No visible update for this turn",
      filter: "Filter", search: "Search chats or updates", any: "All", marked: "Handoffs & review", help: "Local · Named chats in the last 24 hours. Expand a row to read more. Handoff and playtest reports do not grant control.",
      detail: "Project", time: "Recorded", old: "Yesterday", count: "chats", update: "Snapshot", retry: "Showing the last snapshot"
    }
  };
  function el(type, cls, label) {
    const node = document.createElement(type);
    if (cls) node.className = cls;
    if (label != null) node.textContent = label;
    return node;
  }
  function create(host, { onHandoff } = {}) {
    if (!host) return null;
    let running = false, data = null, request = null, lex = words.zh, category = "", error = false;
    const heading = el("h2"), stamp = el("span", "ct-stamp"), refresh = el("button", "ghost-button");
    refresh.type = "button";
    refresh.dataset.teamRefresh = "";
    const head = el("header", "ct-head");
    head.append(heading, stamp, refresh);
    const tools = el("div", "ct-bar"), filters = el("div", "ct-filters");
    const projects = el("select"), search = el("input");
    search.type = "search";
    search.maxLength = 96;
    tools.append(filters, projects, search);
    const status = el("p", "ct-status"), list = el("div", "ct-list"), help = el("p", "ct-help");
    status.setAttribute("role", "status");
    host.replaceChildren(head, tools, status, list, help);
    const clock = sec => new Date(sec * 1000).toTimeString().slice(0, 5);
    const flagged = r => ["hold", "wait", "test", "handoff"].includes(r.tag);
    function showRows() {
      const q = search.value.trim().toLowerCase();
      const rows = (data?.items || []).filter(r => (!projects.value || projects.value === r.project)
        && (!q || [r.name, r.note, r.project].join(" ").toLowerCase().includes(q)));
      const choices = [["", lex.any, rows], ["active", lex.active, rows.filter(r => r.state === "active")],
        ["marked", lex.marked, rows.filter(flagged)]];
      filters.replaceChildren();
      filters.setAttribute("role", "group");
      filters.setAttribute("aria-label", lex.filter);
      for (const [key, name, subset] of choices) {
        const btn = el("button", "", name + " " + subset.length);
        btn.type = "button";
        btn.setAttribute("aria-pressed", String(category === key));
        btn.onclick = () => { category = key; showRows(); filters.querySelector('[aria-pressed="true"]').focus(); };
        filters.append(btn);
      }
      const rank = r => r.tag === "hold" ? 0 : r.tag === "wait" ? 1 : r.name === "Core" ? 2 : flagged(r) ? 3 : r.state === "active" ? 4 : 5;
      const visible = choices.find(([key]) => key === category)[2].sort((a,b) => rank(a) - rank(b) || b.at - a.at);
      const fragment = document.createDocumentFragment();
      for (const r of visible) {
        const row = el("details", "ct-row"), summary = el("summary"), title = el("strong", "", r.name);
        const tag = flagged(r) ? r.tag : (["active","idle","recent"].includes(r.state) ? r.state : "unknown");
        const badge = el("span", "ct-badge ct-" + tag, lex[tag]);
        const note = el("span", "ct-note" + (!r.note ? " ct-muted" : ""), r.note || lex.none);
        const date = new Date(r.at * 1000);
        const yesterday = date.toDateString() !== new Date(data.capturedAt * 1000).toDateString();
        const time = el("time", "", (yesterday ? lex.old + " " : "") + clock(r.at));
        time.dateTime = date.toISOString();
        time.title = date.toLocaleString();
        summary.append(title, badge, note, time);
        const meta = el("div", "ct-meta", [r.project, lex[r.state] || lex.unknown, date.toLocaleString()].join("   ·   "));
        if (onHandoff && r.note.trim() && tag !== "unknown" && !error) {
          const draft = el("button", "", lex.draft);
          draft.type = "button";
          draft.disabled = !!request;
          draft.onclick = () => {
            if (!running || request || error || !row.open || !list.contains(row)) return;
            const source = [r.project, r.name].join(" / ");
            const opened = onHandoff({
              source: JSON.stringify([r.project, r.name, r.at, r.tag, r.note]),
              title: lex.subject + " · " + source,
              body: [source, date.toLocaleString(), lex[tag]].join(" · ") + "\n> " + r.note + "\n\n",
              notice: lex.ready
            });
            if (!opened) { status.textContent = lex.blocked; status.hidden = false; }
          };
          meta.append(draft);
        }
        row.append(summary, meta);
        fragment.append(row);
      }
      list.replaceChildren(fragment);
      const notices = [];
      if (error) notices.push(lex.failed + (data ? " " + lex.retry : ""));
      else if (request && !data) notices.push(lex.loading);
      else if (data && !visible.length) notices.push(lex.empty);
      if (data?.partial) notices.push(lex.partial);
      status.textContent = notices.join(" · ");
      status.hidden = !notices.length;
    }
    function render() {
      heading.textContent = lex.title;
      stamp.textContent = data ? lex.update + " " + clock(data.capturedAt) : "";
      refresh.textContent = lex.refresh;
      const previous = projects.value;
      projects.replaceChildren(new Option(lex.all, ""));
      for (const name of new Set((data?.items || []).map(r => r.project))) projects.add(new Option(name, name));
      if (previous && [...projects.options].some(o => o.value === previous)) projects.value = previous;
      projects.setAttribute("aria-label", lex.detail);
      search.placeholder = lex.search;
      search.setAttribute("aria-label", lex.search);
      help.textContent = lex.help;
      showRows();
    }
    async function load() {
      if (!running || request) return;
      const controller = new AbortController();
      request = controller;
      refresh.disabled = true;
      for (const button of list.querySelectorAll(".ct-meta button")) button.disabled = true;
      error = false;
      if (!data) render();
      const timeout = setTimeout(() => controller.abort(), 7000);
      try {
        const response = await fetch("/api/console/team", {cache:"no-store", mode:"same-origin", redirect:"error",
          headers:{"X-Console-Team":"1"}, signal:controller.signal});
        if (!response.ok) throw Error();
        const result = await response.json();
        if (result.error || !Array.isArray(result.items) || !Number.isFinite(result.capturedAt) ||
            !result.items.every(r => typeof r?.name === "string" && typeof r.note === "string" &&
              typeof r.project === "string" && Number.isFinite(r.at))) throw Error();
        if (request === controller) data = result;
      } catch {
        if (request === controller) error = true;
      } finally {
        clearTimeout(timeout);
        if (request === controller) { request = null; refresh.disabled = false; render(); }
      }
    }
    search.oninput = projects.onchange = showRows;
    refresh.onclick = load;
    return {
      setActive(on, language) {
        const updated = words[language] || words.zh, changed = updated !== lex;
        lex = updated;
        if (running === on) { if (on && changed) render(); return; }
        running = on;
        if (on) { render(); void load(); }
        else {
          request?.abort();
          request = data = null;
          list.replaceChildren();
          projects.replaceChildren();
          refresh.disabled = false;
        }
      }
    };
  }
  window.ConsoleTeam = {create};
})();
