"""Apply or restore Folio appearance settings. Requires tomlkit."""
import argparse
import json
import os
from pathlib import Path
from tempfile import NamedTemporaryFile

import tomlkit


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("action", choices=["apply", "restore"])
    parser.add_argument("backup", type=Path)
    parser.add_argument("--config", type=Path, default=Path.home() / ".codex/config.toml")
    args = parser.parse_args()
    original = args.config.read_bytes()
    document = tomlkit.parse(original.decode("utf-8"))
    desktop = document.setdefault("desktop", {})
    desired = {}
    for variant in ("light", "dark"):
        path = Path(__file__).parent / "plugins/folio/themes" / (variant + ".txt")
        share = json.loads(path.read_text(encoding="utf-8").split(":", 1)[1])
        prefix = "appearance" + variant.title()
        desired[prefix + "ChromeTheme"] = share["theme"]
        desired[prefix + "CodeThemeId"] = share["codeThemeId"]
    if args.action == "apply":
        with args.backup.open("x", encoding="utf-8") as stream:
            json.dump({key: desktop.get(key) for key in desired}, stream, indent=2)
    else:
        saved = json.loads(args.backup.read_text(encoding="utf-8"))
        if saved.keys() != desired.keys():
            raise ValueError("Invalid appearance backup")
        desired = saved
    for key, value in desired.items():
        desktop.pop(key, None)
        if value is not None:
            desktop[key] = value
    result = tomlkit.dumps(document).encode("utf-8")
    verified = tomlkit.parse(result.decode("utf-8"))["desktop"]
    assert all(verified.get(key) == value for key, value in desired.items())
    with NamedTemporaryFile(dir=args.config.parent, delete=False) as stream:
        temporary = Path(stream.name)
        stream.write(result)
    try:
        if args.config.read_bytes() != original:
            raise RuntimeError("Configuration changed during update")
        os.replace(temporary, args.config)
    finally:
        temporary.unlink(missing_ok=True)


if __name__ == "__main__":
    main()
