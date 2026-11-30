"""Command-line entry point for ModelDNA."""

from __future__ import annotations

import argparse
import json
import sys

from modeldna import __version__
from modeldna.licenses import classify_license


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="modeldna",
        description="ModelDNA: AI model lineage and SPDX 3.0 license compliance toolkit.",
    )
    parser.add_argument(
        "--version",
        action="version",
        version=f"modeldna {__version__}",
    )
    subparsers = parser.add_subparsers(dest="command")

    classify_cmd = subparsers.add_parser(
        "classify-license",
        help="Classify a license identifier or SPDX expression.",
    )
    classify_cmd.add_argument(
        "license_id", help="Raw license identifier or SPDX expression."
    )

    return parser


def main(argv: list[str] | None = None) -> int:
    parser = build_parser()
    args = parser.parse_args(argv)

    if args.command == "classify-license":
        result = classify_license(args.license_id)
        print(json.dumps(result.to_dict(), indent=2))
        return 0

    parser.print_help()
    return 0


if __name__ == "__main__":
    sys.exit(main())
