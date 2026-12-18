"""Offline operator utility: never ship login codes with the mini program."""
import re
from pathlib import Path

from django.conf import settings
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction

from trace.db import active, one, rows
from trace.staff import JOBS, issue


def account(subject):
    return one("""SELECT a.* FROM staff_account a JOIN company c ON a.company_id=c.id
                  WHERE c.code='XY-DEMO' AND a.subject_key=%s""",subject)


def private_file(path, value):
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    temporary = path.with_suffix(".new")
    temporary.write_text(value + "\n",encoding="utf-8")
    temporary.replace(path)


def save_code(subject, job, name, site):
    filename = JOBS[job][0] if subject==job else subject
    path = settings.ROOT / ".local" / "生产账号" / (filename+".txt")
    try:
        value = issue(subject,job,name,site)
    except ValueError as error:
        raise CommandError(str(error)) from error
    private_file(path, value)
    if subject == "factory" and (path.parent / "工厂.txt").exists():
        private_file(path.parent / "工厂.txt", value)
    return path


@transaction.atomic
def initialize():
    active("FOR UPDATE OF s")
    folder = settings.ROOT / ".local" / "生产账号"
    old = folder / "工厂.txt"
    if account("factory") and old.exists() and not (folder / "分梳.txt").exists():
        private_file(folder / "分梳.txt", old.read_text(encoding="utf8").strip())
    for role, (_, name, site) in JOBS.items():
        if not account(role):
            save_code(role,role,name,site)


class Command(BaseCommand):
    help = "本机管理员为采集员工开通、重发登录码或停用账号"

    def add_arguments(self, parser):
        parser.add_argument("action",choices=["add","rotate","disable"])
        parser.add_argument("subject",help="预置岗位英文标识，或以 worker- 开头的个人编号")
        parser.add_argument("--job",choices=list(JOBS))
        parser.add_argument("--name")
        parser.add_argument("--site")

    @transaction.atomic
    def handle(self,action,subject,job,name,site,**options):
        if not active("FOR UPDATE OF s"):
            raise CommandError("请先初始化演示库")
        info = account(subject)
        if action=="add":
            if info or not re.fullmatch(r"worker-[A-Za-z0-9_-]{1,32}",subject):
                raise CommandError("需要一个未占用的 worker- 员工编号")
            if not job or not (name or "").strip() or not (site or "").strip():
                raise CommandError("请指定 --name、--job、--site")
        elif not info:
            raise CommandError("找不到员工")
        elif action=="disable":
            rows("UPDATE staff_account SET enabled=false WHERE id=%s",info["id"])
            rows("UPDATE staff_session SET revoked_at=now() WHERE account_id=%s",info["id"])
            self.stdout.write("账号与登录会话已停用")
            return
        else:
            job,name,site = info["role_code"],info["display_name"],info["site_name"]
        self.stdout.write(str(save_code(subject,job,name.strip(),site.strip())))
