"""Short-lived Codex app-server connection. No model turn, shell or approval handling."""
import json
import os
from pathlib import Path
import queue
import re
import subprocess
import threading
import time
import tomllib


class AppSessionError(Exception):
    def __init__(self, code, message, *, unknown=False):
        super().__init__(message)
        self.code, self.unknown = code, unknown


class CodexAppSession:
    """One owned stdio process with an ephemeral context and a fixed tool list."""
    error = AppSessionError
    missing_code = 'connector_missing'

    def __init__(self, executable, cwd, *, timeout=45):
        self.executable, self.cwd, self.timeout = executable, str(cwd), timeout
        self.process = None
        self.incoming, self.sequence = queue.Queue(), 0
        self.thread_id = None

    def __enter__(self):
        command = [self.executable, 'app-server', '--listen', 'stdio://']
        settings = {'hooks': '{}', 'notify': '[]', 'check_for_update_on_startup': 'false',
            'features.apps': 'true', 'features.browser_use': 'false', 'features.computer_use': 'false',
            'apps._default.enabled': 'false', 'apps._default.destructive_enabled': 'false',
            f'apps.{self.connector}.enabled': 'true',
            f'apps.{self.connector}.default_tools_enabled': 'false',
            'project_doc_max_bytes': '0'}
        # Empty tables merge with configuration. Disable configured entries one
        # at a time instead; never read, copy, or log their command/auth values.
        configuration = Path(os.environ.get('CODEX_HOME', str(Path.home() / '.codex'))) / 'config.toml'
        try:
            config = tomllib.loads(configuration.read_text(encoding='utf-8'))
            for group in ('mcp_servers', 'plugins'):
                for name in config.get(group, {}):
                    if re.fullmatch(r'[A-Za-z0-9_@-]+', name):
                        settings[group + '.' + name + '.enabled'] = 'false'
        except (OSError, ValueError):
            pass
        for tool in self.tools:
            settings[f'apps.{self.connector}.tools.' + tool.split('.', 1)[1] + '.enabled'] = 'true'
        for key, value in settings.items():
            command += ['-c', key + '=' + value]
        environment = dict(os.environ)
        # Authentication remains inside the installed CLI. Do not forward
        # incidental API keys or inherited approval overrides to this process.
        for name in list(environment):
            if name.upper() in {'OPENAI_API_KEY', 'CODEX_API_KEY', 'ACCESS_TOKEN'}:
                environment.pop(name)
        self.process = subprocess.Popen(command, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
            stderr=subprocess.DEVNULL, cwd=self.cwd, env=environment,
            creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        threading.Thread(target=self._read, daemon=True).start()
        try:
            self._call('initialize', {'clientInfo': {'name': self.client, 'version': '1.0.0'},
                'capabilities': {'experimentalApi': True}})
            self._send({'method': 'initialized'})
            result = self._call('thread/start', {'cwd': self.cwd, 'ephemeral': True,
                'sandbox': 'read-only', 'approvalPolicy': 'never', 'config': {'project_doc_max_bytes': 0}})
            self.thread_id = result['thread']['id']
            status = self._call('mcpServerStatus/list', {'threadId': self.thread_id,
                'serverName': 'codex_apps', 'limit': 20, 'detail': 'toolsAndAuthOnly'})
            server = next((row for row in status.get('data', []) if row.get('name') == 'codex_apps'), None)
            if not server or not all(name in server.get('tools', {}) for name in self.tools):
                raise self.error(self.missing_code, '当前 Codex 登录尚未提供所需的连接工具。')
            return self
        except Exception:
            self.__exit__(None, None, None)
            raise

    def _read(self):
        try:
            while True:
                line = self.process.stdout.readline(4 * 1024 * 1024 + 1)
                if not line or len(line) > 4 * 1024 * 1024:
                    break
                try:
                    value = json.loads(line)
                except ValueError:
                    break
                if isinstance(value, dict) and ('id' in value or value.get('method') == 'error'):
                    self.incoming.put(value)
        finally:
            self.incoming.put(None)

    def _send(self, value):
        try:
            self.process.stdin.write((json.dumps(value, ensure_ascii=False) + '\n').encode('utf-8'))
            self.process.stdin.flush()
        except (OSError, ValueError, AttributeError):
            raise self.error('codex_connection_closed', 'Codex 连接已结束。', unknown=True) from None

    def _call(self, method, params):
        self.sequence += 1
        identifier = self.sequence
        self._send({'id': identifier, 'method': method, 'params': params})
        deadline = time.monotonic() + self.timeout
        while True:
            try:
                value = self.incoming.get(timeout=max(0.01, deadline - time.monotonic()))
            except queue.Empty:
                raise self.error('codex_response_timeout', '未收到连接回执，本次请求不会自动重发。', unknown=True) from None
            if value is None:
                raise self.error('codex_connection_closed', 'Codex 连接已结束，请核对操作记录。', unknown=True)
            if value.get('id') == identifier and ('result' in value or 'error' in value):
                if 'error' in value:
                    raise self.error('codex_rpc_failed', 'Codex 未完成工具调用。', unknown=True)
                return value.get('result', {})
            if 'id' in value and 'method' in value:
                # This provider never starts inference, accepts approvals, or
                # grants another tool/shell permission.
                self._send({'id': value['id'], 'error': {'code': -32601, 'message': 'Not supported by this connector.'}})

    def __exit__(self, *_):
        if self.process is None:
            return
        try:
            self.process.stdin.close()
        except (OSError, ValueError):
            pass
        try:
            self.process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            # Only our own newly started stdio helper; never an existing shared
            # daemon or the desktop application.
            self.process.terminate()
            try:
                self.process.wait(timeout=5)
            except subprocess.TimeoutExpired:
                self.process.kill()
                self.process.wait(timeout=5)
        if self.process.stdout:
            self.process.stdout.close()
