"""Build or verify only the reviewed Chrome runtime and exercise it offline."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import tempfile
from zipfile import ZIP_DEFLATED, ZipFile

root = Path(__file__).resolve().parents[1]
files = """
manifest.json shelf.html capture.html style.css
catchup-agent.mjs catchup-cache.mjs catchup-ui.mjs catchup-save.mjs companion/catchup.mjs
agent-budget.mjs agent-controls.mjs agent-copy.mjs agent-evidence.mjs
agent-prompts.mjs agent-review.mjs agent-schema.mjs agent-tools.mjs agent-trace.mjs
ai-analysis.mjs ai-backup.mjs ai-catalog-cache.mjs ai-config.mjs ai-credentials.mjs
ai-environment.mjs ai-errors.mjs ai-import.mjs ai-model-rates.mjs ai-models.mjs
ai-more-models.mjs ai-run-trace.mjs ai-runtime-models.mjs ai-stream.mjs ai-ui.mjs
ai-usage.mjs ai-workspace-state.mjs allow-provider.mjs benchmark-ui.mjs
benchmarks/session-2/fixtures.mjs capture.mjs catalog.mjs curator-ui.mjs curator.mjs
feed.mjs hierarchy-picker.mjs public-feed.mjs series.mjs shelf.mjs topics.mjs
webextension.mjs x-account.mjs x-reader.mjs companion/ai-bridge.mjs
companion/database.mjs companion/discovery.mjs companion/server.mjs
""".split()

parser = argparse.ArgumentParser()
parser.add_argument('--build', action='store_true', help='Create a new ZIP without overwriting')
parser.add_argument('--browser', action='store_true', help='Run isolated offline Chromium checks')
args = parser.parse_args()
manifest = json.loads((root / 'manifest.json').read_text())
archive = root / f"Tweetverse-Chrome-v{manifest['version']}.zip"
entries = {'tweetverse/' + name: root / name for name in files}
for source in entries.values():
    if source.resolve() != source or not source.is_file():
        raise ValueError(f'Invalid package source {source.name}')
if args.build:
    with ZipFile(archive, 'x', ZIP_DEFLATED) as package:
        for name, source in entries.items():
            package.write(source, name)

with tempfile.TemporaryDirectory(dir=root, prefix='.package-check-') as directory:
    with ZipFile(archive) as package:
        if sorted(package.namelist()) != sorted(entries) or package.testzip() is not None:
            raise ValueError('Unexpected ZIP entries or CRC failure')
        package.extractall(directory)
    for name, source in entries.items():
        if (Path(directory) / name).read_bytes() != source.read_bytes():
            raise ValueError(f'Extracted file differs: {name}')
    print(archive.name, len(entries), 'files verified', hashlib.sha256(archive.read_bytes()).hexdigest(), flush=True)
    if args.browser:
        build = Path(directory) / 'tweetverse'
        subprocess.run(['node', 'tests/provider-browser.cjs', '--offline', f'--extracted={build}'],
                       cwd=root, check=True)
