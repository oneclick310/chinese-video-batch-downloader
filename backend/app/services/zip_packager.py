"""Fast zero-recompression ZIP bundler tailored for iOS Files app batch downloads."""

from __future__ import annotations

import zipfile
from pathlib import Path


def create_batch_zip(
    files: list[tuple[Path, str]],
    output_zip_path: Path,
) -> Path:
    """Package downloaded videos into a single ZIP using ZIP_STORED (fast, low-CPU)."""
    output_zip_path.parent.mkdir(parents=True, exist_ok=True)
    used_names: dict[str, int] = {}

    with zipfile.ZipFile(output_zip_path, mode="w", compression=zipfile.ZIP_STORED) as zf:
        for file_path, archive_name in files:
            if not file_path.exists():
                continue
            final_name = archive_name
            if final_name in used_names:
                used_names[final_name] += 1
                stem = Path(archive_name).stem
                suffix = Path(archive_name).suffix
                final_name = f"{stem}_{used_names[archive_name]}{suffix}"
            else:
                used_names[final_name] = 1

            zf.write(file_path, arcname=final_name)

    return output_zip_path
