"""Create independent server and optional WeChat test client archives."""
import argparse
import json
import re
from pathlib import Path
from zipfile import ZipFile, ZIP_DEFLATED

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "outputs"


def server():
    paths = [
        ROOT / "requirements.txt", ROOT / "backend/manage.py", ROOT / "shared/geography.json",
        ROOT / "docs/specs/芯元织造-V1.5-数据库审计与性能评测/01-V1.5-空库建表.sql",
    ]
    for folder in ["core", "trace", "trace/migrations"]:
        paths.extend(sorted((ROOT / "backend" / folder).glob("*.py")))
    with ZipFile(OUTPUT / "cashmere-api.zip", "w", ZIP_DEFLATED) as archive:
        archive.write(ROOT / "deploy/wechat/Dockerfile", "Dockerfile")
        for path in paths:
            if path.name != "urls.py":
                archive.write(path, path.relative_to(ROOT).as_posix())


def client(env, service, appid):
    project = ROOT / "miniprogram"
    config = json.loads((project / "project.config.json").read_text("utf-8"))
    if appid:
        if not re.fullmatch(r"wx[a-f0-9]{16}", appid):
            raise ValueError("Invalid AppID")
        config["appid"] = appid
    cloud = {"env": env, "service": service}
    if any(not re.fullmatch(r"[a-zA-Z0-9_-]{1,100}", value) for value in cloud.values()):
        raise ValueError("Invalid environment or service")
    config["setting"].update(urlCheck=True, uploadWithSourceMap=False)
    config["projectname"] = "cashmere-cloud-test"
    with ZipFile(OUTPUT / "cashmere-mini-test.zip", "w", ZIP_DEFLATED) as archive:
        archive.writestr("project.config.json", json.dumps(config, ensure_ascii=False, indent=2))
        archive.writestr("cloud-config.js", "module.exports = " + json.dumps(cloud))
        for path in sorted(project.rglob("*")):
            if path.name in ("project.config.json", "project.private.config.json", "cloud-config.js"):
                continue
            if path.suffix in (".png", ".jpg", ".wxml", ".wxss", ".js", ".json") and path.is_file():
                archive.write(path, path.relative_to(project).as_posix())


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--env")
    parser.add_argument("--service")
    parser.add_argument("--appid")
    args = parser.parse_args()
    OUTPUT.mkdir(exist_ok=True)
    server()
    if args.env or args.service or args.appid:
        if not args.env or not args.service:
            parser.error("Supply both --env and --service")
        client(args.env, args.service, args.appid)
