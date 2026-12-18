from datetime import date, timedelta
from django.core.management.base import BaseCommand, CommandError
from django.db import transaction
from django.utils.timezone import localdate
from trace.db import Problem
from trace.joint_demo import enqueue


class Command(BaseCommand):
    help = "按北京时间为本机演示轮次准备六岗联调样本，按日期去重"

    def add_arguments(self, parser):
        parser.add_argument("--day", type=date.fromisoformat)
        parser.add_argument("--tomorrow", action="store_true", help="同时准备次日批次")

    @transaction.atomic
    def handle(self, **options):
        start = options["day"] or localdate()
        try:
            for offset in range(2 if options["tomorrow"] else 1):
                day = start + timedelta(days=offset)
                self.stdout.write(f"{day} {enqueue(day)}")
        except Problem as error:
            raise CommandError(str(error.detail)) from error
