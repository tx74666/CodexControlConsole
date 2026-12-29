(() => {
  'use strict';
  const byId = id => document.getElementById(id);
  const dialog = byId('phoneCompanionDialog');
  if (!dialog) return;
  const select = byId('phoneCompanionInterface');
  const status = byId('phoneCompanionStatus');
  const start = byId('phoneCompanionStart');
  const renew = byId('phoneCompanionRenew');
  const stop = byId('phoneCompanionStop');
  const qr = byId('phoneCompanionQr');
  const devices = byId('phoneCompanionDevices');
  const qrIp = byId('phoneCompanionQrIp');
  let useIpQr = false;
  qr?.addEventListener('error', () => { qr.hidden = true; });
  let current = null;
  let busy = false;
  let timer = 0;
  let sequence = 0;
  const english = () => /^en(?:-|$)/i.test(document.documentElement?.lang || '');
  const text = (zh, en) => english() ? en : zh;
  let statusText = ['正在读取连接信息…', 'Loading connection settings…'];
  const deviceLabels = [];
  const errors = new Map([
    ['没有可用的 Wi-Fi / Ethernet 地址，请先将电脑接入同一 Wi-Fi。', 'No Wi-Fi or Ethernet address is available. Connect your PC to the same Wi-Fi as your phone.'],
    ['手机入口端口无效。', 'The phone connection port is invalid.'],
    ['当前物理网络与已设置的网络不同。', 'This network differs from the one you set up.'],
    ['请先关闭手机入口，再切换网络地址。', 'Turn off phone access before switching network addresses.'],
    ['无法开启手机入口，地址已变化或端口正被使用。', 'Cannot turn on phone access. The address changed or the port is in use.'],
    ['请先开启手机入口。', 'Turn on phone access first.'],
    ['设备移除请求无效。', 'The request to forget this device is invalid.'],
    ['设备标识无效。', 'The device ID is invalid.'],
    ['手机信任记录目录无效，请在电脑上检查。', 'Check the saved device folder on this PC.'],
    ['手机自动连接设置无效。', 'The automatic phone connection settings are invalid.']
  ]);
  function showStatus(zh, en) {
    statusText = [zh, en];
    status.textContent = text(zh, en);
  }
  function showError(error) {
    const detail = error.message;
    if (errors.has(detail)) showStatus(detail, errors.get(detail));
    else if (detail === 'Failed to fetch') showStatus('无法连接到 Console，请重试。', 'Could not reach Console. Try again.');
    else showStatus('连接设置未完成，请重试。' + (detail || ''), 'Could not update connection settings. Try again.' + (detail ? ' ' + detail : ''));
  }
  // Only update text on a language change. Keep the selected interface, QR image and device buttons intact.
  function translate() {
    status.textContent = text(...statusText);
    if (qrIp) qrIp.textContent = useIpQr
      ? text('改回固定电脑入口', 'Use the permanent PC address')
      : text('二维码打不开？改用 IP 入口', 'QR code not working? Use the IP address');
    for (const [element, zh, en] of deviceLabels) element.textContent = text(zh, en);
    if (!current?.enabled) return;
    const expiry = Date.parse(current.pairingExpiresAt);
    const active = Boolean(current.pairingCode) && Number.isFinite(expiry) && expiry > Date.now();
    byId('phoneCompanionCode').textContent = active ? current.pairingCode : text('请刷新连接二维码', 'Refresh the QR code');
    const time = active ? new Date(expiry).toLocaleTimeString(english() ? 'en-US' : 'zh-CN', {hour:'2-digit', minute:'2-digit'}) : '';
    byId('phoneCompanionExpiry').textContent = active
      ? text(`备用配对码有效至 ${time}，仅可使用一次。`, `This backup code can be used once and expires at ${time}.`)
      : text('备用配对码已使用或过期。连接新手机时可刷新二维码。', 'This backup code was used or has expired. Refresh the QR code to connect a new phone.');
    const count = Number(current.pairedCount) || 0;
    byId('phoneCompanionPeers').textContent = text(`已配对 ${count} 个连接。`, `${count} paired connection${count === 1 ? '' : 's'}`);
  }
  if (document.documentElement && typeof MutationObserver !== 'undefined') {
    new MutationObserver(translate).observe(document.documentElement, {attributes:true, attributeFilter:['lang']});
  }
  translate();
  function render(value) {
    if (!Array.isArray(value.availableInterfaces) && Array.isArray(current?.availableInterfaces)) {
      value = {...value, availableInterfaces: current.availableInterfaces};
    }
    current = value;
    const addresses = Array.isArray(value.availableInterfaces) ? value.availableInterfaces : [];
    const wanted = select.value || value.host;
    select.replaceChildren();
    for (const item of addresses) {
      const option = document.createElement('option');
      option.value = item.address;
      option.textContent = `${item.name} · ${item.address}`;
      select.append(option);
    }
    if (addresses.some(item => item.address === wanted)) select.value = wanted;
    select.disabled = busy || value.enabled;
    start.hidden = Boolean(value.enabled);
    renew.hidden = !value.enabled;
    stop.hidden = !value.enabled;
    start.disabled = busy || !addresses.length;
    renew.disabled = busy;
    stop.disabled = busy;
    byId('phoneCompanionDetails').hidden = !value.enabled;
    statusText = value.enabled
      ? ['手机入口已开启，扫码即可配对。', 'Phone access is on. Scan the QR code to pair.']
      : addresses.length ? ['手机入口已关闭，需要使用时再开启。', 'Phone access is off. Turn it on when needed.']
        : ['没有找到已连接的 Wi‑Fi 或网线，请先连接网络。', 'Connect your PC to Wi-Fi or Ethernet first.'];
    const link = byId('phoneCompanionUrl');
    if (value.enabled) {
      const transferUrl = new URL(useIpQr ? value.url : value.connectionUrl || value.url);
      transferUrl.searchParams.set('tab', 'transfer');
      link.href = transferUrl.href;
      link.textContent = transferUrl.href;
      const qrKey = `${value.qrGeneration || value.url}|${useIpQr ? 'ip' : 'stable'}`;
      if (qr && qr.dataset.url !== qrKey) {
        qr.dataset.url = qrKey;
        qr.hidden = false;
        qr.src = `/api/phone-companion/qr.png?version=${encodeURIComponent(value.qrGeneration || value.url)}${useIpQr ? '&address=ip' : ''}`;
      }
    } else {
      link.removeAttribute('href');
      link.textContent = '';
      if (qr) { qr.hidden = true; qr.removeAttribute('src'); delete qr.dataset.url; }
      byId('phoneCompanionCode').textContent = '';
    }
    if (qrIp) qrIp.hidden = !value.enabled || !value.discovery?.available;
    if (devices) {
      devices.replaceChildren();
      deviceLabels.length = 0;
      const remembered = Array.isArray(value.rememberedDevices) ? value.rememberedDevices : [];
      if (!remembered.length) {
        const empty = document.createElement('p');
        deviceLabels.push([empty, '还没有记住的手机。首次扫码会自动连接并记住。', 'No saved phones yet. Scan the QR code to connect and save your phone.']);
        devices.append(empty);
      }
      for (const device of remembered) {
        const row = document.createElement('div'); row.className = 'phone-remembered-device';
        const label = document.createElement('span');
        if (device.name) label.textContent = device.name;
        else deviceLabels.push([label, '手机', 'Phone']);
        const forget = document.createElement('button'); forget.type = 'button'; forget.className = 'status-button'; forget.disabled = busy;
        deviceLabels.push([forget, '忘记设备', 'Forget device']);
        forget.addEventListener('click', () => act('forget-device', { id: device.id })); row.append(label, forget); devices.append(row);
      }
    }
    translate();
  }
  async function request(action, payload = {}) {
    const response = await fetch(`/api/phone-companion/${action}`, {
      method: action === 'state' ? 'GET' : 'POST',
      headers: action === 'state' ? {} : {'Content-Type':'application/json'},
      ...(action === 'state' ? {} : {body:JSON.stringify(payload)}),
      cache:'no-store'
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || '');
    return result;
  }
  async function refresh() {
    if (busy || !dialog.open) return;
    const ticket = ++sequence;
    try {
      const value = await request('state');
      if (ticket === sequence && dialog.open) render(value);
    } catch (error) {
      if (ticket === sequence) showError(error);
    }
  }
  async function act(action, payload) {
    if (busy) return;
    busy = true;
    ++sequence;
    if (current) render(current);
    if (action === 'start') showStatus('正在开启手机入口…', 'Turning on phone access…');
    else showStatus('正在更新连接…', 'Updating connection…');
    try {
      const next = await request(action, payload);
      busy = false;
      render(next);
    } catch (error) {
      busy = false;
      if (current) render(current);
      showError(error);
    }
  }
  function open() {
    if (!dialog.open) dialog.showModal();
    refresh();
    window.clearInterval(timer);
    timer = window.setInterval(refresh, 15000);
  }
  byId('phoneCompanionOpen').addEventListener('click', open);
  byId('phoneCompanionClose').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {++sequence; window.clearInterval(timer); timer=0;});
  start.addEventListener('click', () => act('start', {host:select.value}));
  renew.addEventListener('click', () => act('pair-code', {}));
  stop.addEventListener('click', () => act('stop', {}));
  qrIp?.addEventListener('click', () => { useIpQr = !useIpQr; if (current) render(current); });
})();
