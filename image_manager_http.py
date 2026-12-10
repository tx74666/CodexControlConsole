"""Desktop-only Image manager dispatch; the HTTP host enforces local origin."""
import re
from urllib.parse import parse_qs, unquote
from external_app_launcher import reveal_file_in_explorer


def _state_with_notion(state, notion):
    provider_state = getattr(notion, 'state', None)
    return {**state, **provider_state(local_state=state)} if callable(provider_state) else state


def _with_notion_state(result, notion):
    if isinstance(result, dict) and isinstance(result.get('state'), dict):
        return {**result, 'state': _state_with_notion(result['state'], notion)}
    return result


def image_get(service, action, query, notion=None, watch=None):
    values = parse_qs(query, keep_blank_values=True)
    if any(len(value) != 1 for value in values.values()):
        raise ValueError('图片查询参数不可重复。')
    values = {key: value[0] for key, value in values.items()}
    if action == 'state' and not values:
        result = _state_with_notion(service.state(), notion)
        if watch is not None:
            result['localWatch'] = watch.status(result.get('root'))
        return result
    if (action == 'revision' and values.get('expectedRoot')
            and not set(values) - {'expectedRoot', 'since'} and len(values.get('since', '')) <= 256):
        current = service.local_revision(values['expectedRoot'])
        result = {'root': current['root'], 'localRevision': current['revision'],
                  'changed': values.get('since') != current['revision']}
        if watch is not None:
            result['localWatch'] = watch.status(current['root'])
        return result
    if action == 'operation' and not set(values) - {'requestId'} and notion is not None:
        return notion.operation(values.get('requestId'))
    if action == 'delete-operation' and set(values) == {'expectedRoot', 'requestId'} and values.get('expectedRoot'):
        return _with_notion_state(service.delete_operation(values), notion)
    if (action == 'preview' or action.startswith('original/')) and not set(values) - {'path', 'expectedRoot', 'space'}:
        if not values.get('expectedRoot'):
            raise ValueError('请先选择图片文件夹。')
        item = service.image(values.get('path'), values['expectedRoot'], space=values.get('space', 'root'))
        if action != 'preview' and unquote(action.removeprefix('original/')) != item['name']:
            raise ValueError('原图文件名与图库记录不匹配。')
        return item
    raise ValueError('图片读取地址无效。')


def image_post(service, action, payload, notion=None):
    return _with_notion_state(_image_post(service, action, payload, notion), notion)


def _image_post(service, action, payload, notion=None):
    if not isinstance(payload, dict):
        raise ValueError('图片请求内容必须是对象。')
    if action == 'config':
        if notion is not None and notion.busy:
            raise ValueError('图片正在同步，请等本次结果返回后再更换位置。')
        if set(payload) - {'root', 'deviceRoot', 'notionPage', 'expectedRoot'}:
            raise ValueError('图片文件夹设置无效。')
        return _state_with_notion(service.configure(payload), notion)
    if not isinstance(payload.get('expectedRoot'), str) or not payload['expectedRoot']:
        raise ValueError('图片文件夹身份缺失，请重新读取。')
    if action == 'reveal' and set(payload) == {'expectedRoot', 'path', 'space'}:
        item = service.image(payload['path'], payload['expectedRoot'], space=payload['space'])
        reveal_file_in_explorer(item['path'])
        return {'revealed': True}
    if action in {'scan', 'apply', 'restore', 'metadata', 'naming-apply', 'naming-restore', 'delete', 'delete-restore'} and notion is not None and notion.busy:
        raise ValueError('图片正在同步，请等本次结果返回后再修改本地图片或方案。')
    if action == 'scan' and not set(payload) - {'expectedRoot'}:
        return service.scan(payload)
    if action == 'apply' and not set(payload) - {'expectedRoot', 'planId', 'decisions'}:
        return service.apply(payload)
    if action == 'restore' and not set(payload) - {'expectedRoot', 'planId'}:
        return service.restore(payload)
    if action == 'metadata' and not set(payload) - {'expectedRoot', 'path', 'sha256', 'space', 'groupTitle', 'variantLabel', 'derivedFromId'}:
        return service.annotate(payload)
    if action == 'naming-plan' and not set(payload) - {'expectedRoot', 'entries'}:
        return service.naming_plan(payload)
    if action == 'naming-apply' and not set(payload) - {'expectedRoot', 'planId'}:
        return service.naming_apply(payload)
    if action == 'naming-restore' and not set(payload) - {'expectedRoot', 'planId'}:
        return service.naming_restore(payload)
    if action == 'delete' and set(payload) == {'expectedRoot', 'path', 'sha256', 'requestId'}:
        return service.delete(payload)
    if action == 'delete-restore' and set(payload) == {'expectedRoot', 'requestId'}:
        return service.delete_restore(payload)
    if action == 'sync' and not set(payload) - {'expectedRoot', 'source', 'target', 'requestId', 'retryOf'}:
        source, target = payload.get('source'), payload.get('target')
        if source not in {'local', 'console', 'device', 'notion'} or target not in {'console', 'local', 'device', 'notion', 'all'}:
            raise ValueError('请选择同步来源和目标。')
        if 'retryOf' in payload:
            previous, current = payload['retryOf'], payload.get('requestId')
            if (source not in {'console', 'local'} or target != 'notion'
                    or not isinstance(previous, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', previous)
                    or not isinstance(current, str) or not re.fullmatch(r'[A-Za-z0-9_-]{1,100}', current)
                    or previous == current):
                raise ValueError('重试缺失原图需要新的请求编号，并保持 Console 到 Notion 的方向。')
        if source == 'notion' or target in {'notion', 'all'}:
            if notion is None:
                raise ValueError('Notion 同步连接尚未就绪；本地图库与导入功能可以正常使用。')
            return notion.sync(payload)
        if notion is not None and notion.busy:
            raise ValueError('图片正在同步，请等本次结果返回后再更新本地或设备图库。')
        if source == 'local' and target == 'console':
            return service.scan({'expectedRoot': payload['expectedRoot']})
        if source in {'local', 'console'} and target == 'local':
            return service.scan({'expectedRoot': payload['expectedRoot']})
        if source in {'local', 'console'} and target == 'device':
            if not service.state().get('deviceRoot'):
                return service.scan({'expectedRoot': payload['expectedRoot']})
            return service.sync_device({'expectedRoot': payload['expectedRoot'], 'direction': 'to-device'})
        if source == 'device' and target == 'console':
            return service.sync_device({'expectedRoot': payload['expectedRoot'], 'direction': 'from-device'})
        if source == 'console' and target == 'console':
            return service.scan({'expectedRoot': payload['expectedRoot']})
        raise ValueError('此同步方向不适用。')
    raise ValueError('图片操作地址或参数无效。')
