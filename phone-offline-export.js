(() => {
  'use strict';
  const button = document.getElementById('phoneOfflineExport');
  const status = document.getElementById('phoneOfflineExportStatus');
  if (!button || !status) return;
  let message = null;
  function translate() {
    if (message) status.textContent = /^en(?:-|$)/i.test(document.documentElement?.lang || '') ? message.en : message.zh;
  }
  function showStatus(zh, en) {
    message = {zh, en};
    translate();
  }
  if (document.documentElement && typeof MutationObserver !== 'undefined') {
    new MutationObserver(translate).observe(document.documentElement, {attributes:true, attributeFilter:['lang']});
  }
  button.addEventListener('click', async () => {
    if (button.disabled) return;
    button.disabled = true;
    showStatus('正在整理计划、阅读资料与带时间的设备摘要…', 'Preparing plans, reading material and a timestamped device summary…');
    try {
      const response = await fetch('/api/phone-offline/export', {
        method: 'POST', credentials: 'same-origin', mode: 'same-origin', cache: 'no-store', redirect: 'error',
        headers: {'Content-Type':'application/json'}, body: '{}'
      });
      const payload = await response.json();
      if (!response.ok) {
        if (payload.error === '离线资料未导出，请检查 Document 中选择的资料库。') {
          return showStatus('离线资料未导出，请检查“资料与设备”中选择的资料库。', 'Export failed. Check the library selected in Documents & Devices.');
        }
        throw new Error(payload.error || '');
      }
      if (payload.format !== 'codex-console-phone-data' || payload.schemaVersion !== 1) {
        return showStatus('资料格式无效，请更新 Console 后重试。', 'Invalid data format. Update Console and try again.');
      }
      const objectUrl = URL.createObjectURL(new Blob([JSON.stringify(payload)], {type:'application/json'}));
      const link = document.createElement('a');
      link.href = objectUrl; link.download = `Console-手机资料-${new Date().toISOString().slice(0,10)}.json`;
      document.body.append(link); link.click(); link.remove();
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 60000);
      showStatus('已导出。把这个文件送到 iPhone，在离线手机版的设置中导入即可。音乐在手机中另行保存或导入。',
        'Export complete. Copy the file to your iPhone and import it in the offline app’s settings. Save or import music separately on your phone.');
    } catch (error) {
      const detail = error.message;
      if (detail === 'Failed to fetch') showStatus('无法连接到 Console，请重试。', 'Could not reach Console. Try again.');
      else showStatus('导出未完成，请重试。' + (detail || ''), 'Export failed. Try again.' + (detail ? ' ' + detail : ''));
    } finally {
      button.disabled = false;
    }
  });
})();
