"""Background task that periodically deletes expired temporary downloads."""

from __future__ import annotations

import asyncio
import logging

from app.config import settings
from app.services.batch_manager import batch_manager

logger = logging.getLogger(__name__)


async def run_cleanup_loop() -> None:
    """Continuously remove expired batch folders to keep free-tier storage clean."""
    while True:
        try:
            await asyncio.sleep(settings.cleanup_interval_seconds)
            removed = batch_manager.cleanup_expired()
            if removed > 0:
                logger.info("Cleaned up %d expired batch job(s).", removed)
        except asyncio.CancelledError:
            break
        except Exception as exc:
            logger.warning("Cleanup loop error: %s", exc)
