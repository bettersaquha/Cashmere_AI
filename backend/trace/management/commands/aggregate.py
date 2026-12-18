import logging
import time

from django.core.management.base import BaseCommand
from django.db import DatabaseError, connections
from trace.board import INTERVAL, tick

log = logging.getLogger(__name__)


class Command(BaseCommand):
    def handle(self, **options):
        while True:
            start = time.monotonic()
            try:
                tick()
            except DatabaseError:
                log.exception("汇总失败，保留上次快照，下个周期重试")
            finally:
                connections.close_all()
            time.sleep(max(0, INTERVAL - (time.monotonic() - start)))
