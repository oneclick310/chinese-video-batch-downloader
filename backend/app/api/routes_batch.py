"""Endpoints for creating, polling, retrying, and cancelling batch download jobs."""

from __future__ import annotations

from fastapi import APIRouter, HTTPException

from app.config import settings
from app.models.schemas import BatchJobState, CreateBatchRequest
from app.services.batch_manager import batch_manager
from app.services.url_parser import validate_public_url

router = APIRouter(prefix="/api/batches", tags=["batches"])


@router.post("", response_model=BatchJobState)
async def create_batch(payload: CreateBatchRequest) -> BatchJobState:
    """Start a new batch download job for up to MAX_BATCH_SIZE authorized URLs."""
    if not payload.authorized_confirmed:
        raise HTTPException(
            status_code=400,
            detail="Please confirm that you only download from authorized or permitted sources.",
        )

    if len(payload.items) > settings.max_batch_size:
        raise HTTPException(
            status_code=400,
            detail=f"Maximum {settings.max_batch_size} videos allowed per batch.",
        )

    for item in payload.items:
        is_valid, err_code = validate_public_url(item.url)
        if not is_valid:
            raise HTTPException(
                status_code=400,
                detail=f"Blocked invalid or private URL ({err_code}): {item.url}",
            )

    return batch_manager.create_batch(payload)


@router.get("/{batch_id}", response_model=BatchJobState)
async def get_batch_status(batch_id: str) -> BatchJobState:
    """Return live progress and download links for a batch job."""
    state = batch_manager.get_batch(batch_id)
    if not state:
        raise HTTPException(status_code=404, detail="Batch job not found or expired.")
    return state


@router.post("/{batch_id}/items/{item_id}/retry", response_model=BatchJobState)
async def retry_batch_item(batch_id: str, item_id: str) -> BatchJobState:
    """Retry a failed or cancelled video item inside a batch."""
    state = batch_manager.retry_item(batch_id, item_id)
    if not state:
        raise HTTPException(status_code=404, detail="Batch job or item not found.")
    return state


@router.post("/{batch_id}/items/{item_id}/cancel", response_model=BatchJobState)
async def cancel_batch_item(batch_id: str, item_id: str) -> BatchJobState:
    """Cancel a queued or running video item inside a batch."""
    state = batch_manager.cancel_item(batch_id, item_id)
    if not state:
        raise HTTPException(status_code=404, detail="Batch job or item not found.")
    return state
