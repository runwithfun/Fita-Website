"""Exercise the same publisher installed on the site host without network access."""
import io
from pathlib import Path
import runpy
import tarfile
import tempfile
import unittest

ROOT = Path(__file__).resolve().parents[1]
publish = runpy.run_path(str(ROOT / 'ops/receive-site.py'))['publish']


def package(source):
    stream = io.BytesIO()
    with tarfile.open(fileobj=stream, mode='w', format=tarfile.USTAR_FORMAT) as archive:
        archive.add(ROOT / source, arcname='.')
    stream.seek(0)
    return stream


class PublishTest(unittest.TestCase):
    def test_only_complete_english_build_can_replace_live_site(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            command = 'publish ' + '1' * 40
            publish(root, command, package('_site-en'))
            current = root / 'current'
            first = current.resolve()
            self.assertEqual((current / 'version.txt').read_text().strip(), '1' * 40)
            self.assertEqual((current / 'privacy.html').read_bytes(), (ROOT / '_site-en/privacy.html').read_bytes())
            with self.assertRaises(ValueError):
                publish(root, command, package('_site'))
            with self.assertRaises(ValueError):
                publish(root, command, io.BytesIO(b'incomplete'))
            self.assertEqual(current.resolve(), first)
            publish(root, 'publish ' + '2' * 40, package('_site-en'))
            self.assertNotEqual(current.resolve(), first)
            self.assertTrue((first / 'index.html').is_file())


if __name__ == '__main__':
    unittest.main()
