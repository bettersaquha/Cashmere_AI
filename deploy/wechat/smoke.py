"""Run only the generated service archive against a disposable local PostgreSQL DB."""
import os
import secrets
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

import psycopg
from psycopg import sql
from package import ROOT, OUTPUT, server


def run(snapshot=None):
    server()
    password = (ROOT / ".local/pg.pass").read_text().strip()
    name = "wx_smoke_" + secrets.token_hex(8)
    with TemporaryDirectory() as workspace, ZipFile(OUTPUT / "cashmere-api.zip") as archive:
        assert all(".local" not in path and password.encode() not in archive.read(path)
                   for path in archive.namelist())
        archive.extractall(workspace)
        env = dict(os.environ, CASHMERE_CLOUD="1", WX_APPID="wx-smoke",
                   DJANGO_SECRET_KEY=secrets.token_urlsafe(64), DJANGO_ALLOWED_HOSTS="testserver",
                   PGHOST="127.0.0.1", PGPORT="55476", PGUSER="linen", PGPASSWORD=password,
                   PGDATABASE=name, PGSSLMODE="disable", DJANGO_SETTINGS_MODULE="core.settings")
        with psycopg.connect(dbname="postgres", host="127.0.0.1", port=55476, user="linen",
                             password=password, autocommit=True) as admin:
            admin.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
            try:
                def manage(*args):
                    subprocess.run([sys.executable, "backend/manage.py", *args],
                                   cwd=workspace, env=env, check=True)
                manage("check")
                manage("migrate", "--noinput")
                manage("shell", "-c", TEST)
                if snapshot is not None:
                    env["DEMO_EXPORT"] = str(snapshot.resolve())
                    manage("shell", "-c", EXPORT)
            finally:
                admin.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(name)))


EXPORT = """
import json, os
from pathlib import Path
from django.test import Client
c = Client(HTTP_X_WX_APPID='wx-smoke', HTTP_X_WX_OPENID='smoke')
routes = {'/api/v1/demo':c.get('/api/v1/demo').json()}
for token in ['G-0286','G-0287','G-0321']:
    path = '/api/v1/public/items/' + token
    item = c.get(path).json()
    assert item['status']=='published' and item['dataset']=='demo'
    routes[path] = item
    for report in item['reports']:
        url = path + '/reports/' + report['id']
        routes[url] = c.get(url).json()
        assert routes[url]['id']==report['id']
for data in routes.values():
    data['read_only'] = True
Path(os.environ['DEMO_EXPORT']).write_text(json.dumps(routes,ensure_ascii=False),encoding='utf-8')
"""

TEST = """
from django.test import Client
from trace.seed import seed
from trace.db import one
public = '/api/v1/public/'
item = public + 'items/G-0286'
c = Client(HTTP_X_WX_APPID='wx-smoke', HTTP_X_WX_OPENID='smoke')
assert c.get('/healthz').status_code == 200
assert c.get('/readyz').status_code == 503
seed()
assert c.get('/readyz').status_code == 200
assert Client().get(item).status_code == 403
assert c.get(item, HTTP_X_WX_APPID='wrong').status_code == 403
assert c.get(item, HTTP_HOST='unknown.test').status_code == 400
for suffix in ['ops','demo/reset','staff/login','records','dashboard/snapshot','me/sale-items/G-0286/feedback/first']:
    assert c.post('/api/v1/'+suffix, HTTP_X_DEMO_ROLE='admin').status_code == 404
result=c.get(item).json()
assert result['finished_lot']=='C-09' and result['display_code']=='G-0286'
report=result['reports'][0]['id']
assert c.get(item+'/reports/'+report).json()['items']
assert c.get(public+'items/G-0000').status_code==404
body=dict(round=result['round'],token='G-0286',event_id='scan-a',session='ignored')
for expected in (True,False,False):
    r=c.post(public+'visits',body,content_type='application/json')
    assert r.json()['counted'] is expected, r.content
    if not expected:
        body.update(event_id='scan-b',session='new')
assert one('SELECT count(*) AS n FROM visit')['n']==1
print('PASS: isolation, readiness, permissions, trace, report, visit deduplication')
"""

if __name__ == "__main__":
    run()
