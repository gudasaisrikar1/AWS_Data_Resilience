"""Packages AWS Lambda ZIP bundles containing backend/app + handler entrypoint."""

from __future__ import annotations

import argparse
import zipfile
from pathlib import Path

LAMBDA_DIR = Path(__file__).resolve().parent
PROJECT_ROOT = LAMBDA_DIR.parents[1]
APP_DIR = PROJECT_ROOT / "backend" / "app"
DIST_DIR = LAMBDA_DIR / "dist"

HANDLERS = ("backup_handler.py", "restore_handler.py", "validation_handler.py")


def build_lambda_zip(handler_filename: str, output_dir: Path = DIST_DIR) -> Path:
    """Create a deployment zip with app/ and the specified handler at archive root."""
    handler_path = LAMBDA_DIR / handler_filename
    if not handler_path.is_file():
        raise FileNotFoundError(f"Handler not found: {handler_path}")

    output_dir.mkdir(parents=True, exist_ok=True)
    zip_name = handler_filename.replace("_handler.py", "_lambda.zip")
    zip_path = output_dir / zip_name

    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_DEFLATED) as zf:
        zf.write(handler_path, arcname=handler_filename)
        for file_path in APP_DIR.rglob("*"):
            if file_path.is_dir() or "__pycache__" in file_path.parts or file_path.suffix == ".pyc":
                continue
            rel = Path("app") / file_path.relative_to(APP_DIR)
            zf.write(file_path, arcname=rel.as_posix())

    return zip_path


def main() -> None:
    parser = argparse.ArgumentParser(description="Package AWS Lambda deployment archives")
    parser.add_argument("--out", default=str(DIST_DIR), help="Output directory for zip files")
    args = parser.parse_args()

    out_dir = Path(args.out)
    for handler in HANDLERS:
        created = build_lambda_zip(handler, output_dir=out_dir)
        print(f"Packaged {created} ({created.stat().st_size} bytes)")
    print(
        "\nNote: Lambda Python 3.13 includes boto3 natively. Install pure/Linux wheels "
        "(pydantic, python-dotenv) into a Lambda Layer or package dir with:\n"
        "  pip install --platform manylinux2014_x86_64 --only-binary=:all: "
        "--python-version 3.13 -t <layer>/python pydantic python-dotenv"
    )


if __name__ == "__main__":
    main()
