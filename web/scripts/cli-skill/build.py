"""Build the trusted, account-independent WCPD Skill for the file KB image."""
import hashlib
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

HERE = Path(__file__).resolve().parent
ASSETS = HERE.parents[2] / "services/file-kb/src/assets"
FILES = {
    "SKILL.md": HERE / "SKILL.md",
    "scripts/start.cjs": HERE / "start.cjs",
    "scripts/prepare.cjs": HERE / "prepare.cjs",
    "scripts/wcpd-connect.cjs": HERE.parents[1] / "public/tools/wcpd-local-cli.cjs",
    "scripts/runtime/package.json": HERE / "runtime/package.json",
    "scripts/runtime/package-lock.json": HERE / "runtime/package-lock.json",
}


def pack():
    buf = BytesIO()
    with ZipFile(buf, "w") as archive:
        for name, source in FILES.items():
            data = source.read_bytes()
            if name.endswith(".json"):
                if hashlib.sha256(data).hexdigest() not in (HERE / "prepare.cjs").read_text("utf8"):
                    raise ValueError(f"Unexpected runtime manifest digest for {name}")
            else:
                data = data.replace(b"\r\n", b"\n")
            info = ZipInfo("wcpd-cli-connect/" + name)
            info.create_system = 3
            info.external_attr = 0o100644 << 16
            archive.writestr(info, data, compress_type=ZIP_DEFLATED, compresslevel=9)
    return buf.getvalue()


if __name__ == "__main__":
    payload = pack()
    digest = hashlib.sha256(payload).hexdigest()
    ASSETS.mkdir(parents=True, exist_ok=True)
    (ASSETS / "wcpd-cli-setup.zip").write_bytes(payload)
    (ASSETS / "wcpd-cli-setup.sha256").write_bytes((digest + "\n").encode("ascii"))
    print("WCPD CLI Skill", len(payload), "bytes", digest)
