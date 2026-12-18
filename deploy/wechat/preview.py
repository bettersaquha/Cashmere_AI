"""Export only sample data produced in the disposable smoke-test database."""
import argparse
import json
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZipFile, ZIP_DEFLATED

from package import client, ROOT, OUTPUT
from smoke import run


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    for key in ["appid", "env", "service"]:
        parser.add_argument("--" + key, required=True)
    args = parser.parse_args()
    with TemporaryDirectory() as work:
        sample = Path(work) / "sample.json"
        run(snapshot=sample)
        client(args.env, args.service, args.appid)
        routes = json.loads(sample.read_text("utf-8"))
        with ZipFile(OUTPUT / "cashmere-preview.zip", "w", ZIP_DEFLATED) as archive:
            archive.write(ROOT / "deploy/wechat/preview.cjs", "preview.cjs")
            archive.write(ROOT / "deploy/wechat/preview.Dockerfile", "Dockerfile")
            archive.writestr("public.json", json.dumps({"appId":args.appid, "routes":routes},ensure_ascii=False))
