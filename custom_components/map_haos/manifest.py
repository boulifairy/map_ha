import json
import os

CURRENT_PATH = os.path.dirname(__file__)


class Manifest():
    """读取 manifest.json 里的 domain / name / version。"""

    def __init__(self):
        self.manifest_path = f'{CURRENT_PATH}/manifest.json'
        self.update()

    def update(self):
        data = {}
        try:
            with open(self.manifest_path, encoding='utf-8') as f:
                data = json.load(f)
        except (OSError, ValueError):
            data = {}
        self.domain = data.get('domain')
        self.name = data.get('name')
        self.version = data.get('version')
        self.documentation = data.get('documentation')


manifest = Manifest()