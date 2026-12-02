import importlib.util
import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from urllib.parse import unquote

path = Path(__file__).resolve().parents[3] / 'docker/browser/controller.py'
spec = importlib.util.spec_from_file_location('wcpd_controller', path)
controller = importlib.util.module_from_spec(spec)
spec.loader.exec_module(controller)


class TabLifecycle(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        controller.TAB_FILE = str(Path(self.temp.name) / 'tabs.json')
        controller.TABS = {}
        controller.CANCELLED = {}
        self.pages = []
        self.calls = []
        self.counter = 0
        self.mock = patch.object(controller, 'cdp', self.cdp)
        self.mock.start()

    def tearDown(self):
        self.mock.stop()
        self.temp.cleanup()

    def cdp(self, path, method='GET', parse=True):
        self.calls.append(path)
        if path == '/json/list':
            return list(self.pages)
        if path.startswith('/json/new?'):
            self.counter += 1
            item = {'type': 'page', 'id': str(self.counter), 'url': unquote(path.split('?', 1)[1])}
            self.pages.append(item)
            return item
        if path.startswith('/json/close/'):
            target = path.rsplit('/', 1)[1]
            self.pages = [p for p in self.pages if p['id'] != target]
            return b'Target is closing'
        raise AssertionError(path)

    def test_close_final_link_keeps_blank_window_and_retry_is_idempotent(self):
        key = 'wcpd-open-00000001'
        controller.open_tab('https://workbuddy.link/a', key)
        controller.open_tab('https://workbuddy.link/a', key)
        self.assertEqual(len(self.pages), 1)
        self.assertIn(key, json.loads(Path(controller.TAB_FILE).read_text()))
        controller.close_tab(key)
        self.assertEqual([p['url'] for p in self.pages], ['about:blank'])
        self.assertLess(self.calls.index('/json/new?about%3Ablank'), self.calls.index('/json/close/1'))
        self.assertNotIn(key, controller.TABS)

    def test_close_only_owned_target_and_early_close_cancels_pending_open(self):
        controller.open_tab('https://workbuddy.link/a', 'wcpd-open-00000001')
        controller.open_tab('https://workbuddy.link/b', 'wcpd-open-00000002')
        controller.close_tab('wcpd-open-00000001')
        self.assertEqual([p['url'] for p in self.pages], ['https://workbuddy.link/b'])
        controller.close_tab('wcpd-open-00000003')
        result = controller.open_tab('https://workbuddy.link/c', 'wcpd-open-00000003')
        self.assertTrue(result['cancelled'])
        self.assertEqual(len(self.pages), 1)

    def test_native_empty_window_recovers_but_deliberate_stop_does_not(self):
        with patch.object(controller.os.path, 'exists', return_value=False):
            self.assertTrue(controller.ensure_page())
        self.assertEqual(self.pages[0]['url'], 'about:blank')
        self.pages.clear()
        with patch.object(controller.os.path, 'exists', return_value=True):
            self.assertFalse(controller.ensure_page())
        self.assertEqual(len(self.pages), 0)


if __name__ == '__main__':
    unittest.main()
