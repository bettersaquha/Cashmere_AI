from django.core.management.base import BaseCommand
from django.conf import settings
from trace.seed import seed
from trace.staff import console_key
from .staff_account import initialize, private_file


class Command(BaseCommand):
    def handle(self, **options):
        self.stdout.write(str(seed()))
        initialize()
        private_file(settings.ROOT / ".local" / "console.key", console_key())
